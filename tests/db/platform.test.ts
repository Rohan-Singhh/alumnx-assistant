import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { clear, db, many, newVisitor } from '../setup-db';
import type { Reply } from '../../src/contracts';
import { reserve, settle } from '../../src/costs/budget';
import { claimLabel } from '../../src/labels/process';
import { allow } from '../../src/platform/limits';
import { getConversation, getTurn, setRating } from '../../src/platform/queries';
import { newSession, sessionHash } from '../../src/platform/session';
import { claimTurn, failTurn, finishTurn, renewLease } from '../../src/platform/turns';

beforeEach(async () => {
  await clear();
});
afterAll(() => db().end());

const reply: Reply = {
  outcome: 'chat',
  blocks: [{ source: 'plain', text: 'Hi' }],
  jobs: [],
  showContact: false,
  kbVersion: 1,
};
const message = (visitorId: string, conversationId: string = randomUUID()) => ({
  visitorId,
  conversationId,
  clientMessageId: randomUUID() as string,
  text: 'hello',
});
const claimed = async (m: ReturnType<typeof message>) => {
  const c = await claimTurn(m);
  if (c.state !== 'run') throw new Error(c.state);
  return c.lease;
};

test('the same message sent 50 times at once runs once', async () => {
  const m = message(await newVisitor());
  const states = (await many(50, () => claimTurn(m))).map((c) => c.state);
  expect(states.filter((s) => s === 'run')).toHaveLength(1);
  expect(states.filter((s) => s === 'running')).toHaveLength(49);
});
test('two different messages at once: one runs, the other waits', async () => {
  const visitor = await newVisitor();
  const chat = randomUUID();
  const states = (await many(2, () => claimTurn(message(visitor, chat)))).map((c) => c.state).sort();
  expect(states).toEqual(['busy', 'run']);
});
test('a finished message gives back its saved reply', async () => {
  const m = message(await newVisitor());
  const lease = await claimed(m);
  expect(await finishTurn(lease, reply, 'Hi')).toBe(true);
  expect(await finishTurn(lease, reply, 'Hi')).toBe(false);
  expect(await claimTurn(m)).toEqual({ state: 'done', turnId: lease.turnId });
});
test('a server that lost its lease cannot save over the new one', async () => {
  const m = message(await newVisitor());
  const old = await claimed(m);
  await db().query(`update turn set lease_until = now() - interval '1 second'`);
  expect(await renewLease(old)).toBe(false);
  const fresh = await claimed(m);
  expect(await finishTurn(old, reply, 'old')).toBe(false);
  expect(await finishTurn(fresh, reply, 'new')).toBe(true);
});
test('a failing message is tried three times, however often it is sent', async () => {
  const m = message(await newVisitor());
  let runs = 0;
  for (let i = 0; i < 10; i++) {
    const c = await claimTurn(m);
    if (c.state === 'run') {
      runs++;
      await failTurn(c.lease, 'model_down');
    } else expect(c.state).toBe('gave_up');
  }
  expect(runs).toBe(3);
});
test('nobody can read, rate or write in another person’s chat', async () => {
  const [me, other] = [await newVisitor(), await newVisitor()];
  const m = message(me);
  const lease = await claimed(m);
  await finishTurn(lease, reply, 'Hi');
  expect(await getConversation(m.conversationId, other)).toBeNull();
  expect(await getTurn(lease.turnId, other)).toBeNull();
  expect(await setRating(lease.turnId, other, 'happy')).toBe(false);
  expect((await claimTurn({ ...message(other, m.conversationId) })).state).toBe('not_yours');
  expect((await getConversation(m.conversationId, me))?.turns).toHaveLength(1);
});
test('400 calls at once never pass the daily cap', async () => {
  const call = { pool: 'public' as const, stage: 'agent' as const, model: 'm', maxInput: 0, maxOutput: 0 };
  const ids = await many(400, () => reserve(call, '2027-01-01', 10, 1000));
  expect(ids.filter(Boolean)).toHaveLength(100);
  const usage = { input: 1, cached: 0, output: 1, thinking: 0 };
  await many(100, (i) => settle(ids.filter(Boolean)[i]!, 4, usage, 'p', 1));
  await settle(ids.find(Boolean)!, 4, usage, 'p', 1); // settling twice changes nothing
  const {
    rows: [day],
  } = await db().query('select reserved, spent from budget_day');
  expect(day).toEqual({ reserved: 0, spent: 400 });
});
test('rate limits hold under load, and count by weight', async () => {
  expect((await many(100, () => allow('a', 12, 60))).filter(Boolean)).toHaveLength(12);
  expect(await allow('b', 10, 60, 4)).toBe(true);
  expect(await allow('b', 10, 60, 4)).toBe(true);
  expect(await allow('b', 10, 60, 4)).toBe(false);
  expect(await allow('b', 10, 60, 2)).toBe(true);
});
test('a label waits for the next message, runs once at a time, and stops after three failures', async () => {
  const visitor = await newVisitor();
  const chat = randomUUID();
  const first = await claimed(message(visitor, chat));
  await finishTurn(first, reply, 'Hi');
  expect(await claimLabel()).toBeNull(); // two quiet minutes have not passed
  const second = await claimed(message(visitor, chat));
  const got = (await many(10, () => claimLabel())).filter(Boolean);
  expect(got.map((g) => g!.turn_id)).toEqual([first.turnId]);
  for (let i = 0; i < 5; i++) {
    await db().query(
      `update label_job set lease_until = now() - interval '1 second' where status = 'running'`,
    );
    await claimLabel();
  }
  expect(
    (await db().query('select status, attempts from label_job where turn_id = $1', [first.turnId])).rows[0],
  ).toEqual({ status: 'dead', attempts: 3 });
  await failTurn(second, 'internal');
});
test('deleting a visitor removes everything but unlinked cost rows', async () => {
  const visitor = await newVisitor();
  const m = message(visitor);
  const lease = await claimed(m);
  await reserve(
    {
      pool: 'public',
      stage: 'agent',
      model: 'm',
      maxInput: 0,
      maxOutput: 0,
      turnId: lease.turnId,
      conversationId: m.conversationId,
    },
    '2027-01-01',
    5,
    100,
  );
  await finishTurn(lease, reply, 'Hi');
  await setRating(lease.turnId, visitor, 'happy');
  await db().query('delete from visitor where id = $1', [visitor]);
  for (const table of ['conversation', 'turn', 'rating', 'label_job'])
    expect((await db().query(`select 1 from ${table}`)).rowCount, table).toBe(0);
  expect((await db().query('select turn_id, conversation_id from model_call')).rows).toEqual([
    { turn_id: null, conversation_id: null },
  ]);
});
test('a changed cookie is refused', () => {
  const session = newSession();
  expect(sessionHash(session)).toBeTruthy();
  expect(sessionHash(`${session}x`)).toBeNull();
  expect(sessionHash(session.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')))).toBeNull();
});
