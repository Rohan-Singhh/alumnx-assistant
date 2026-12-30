import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { clear, db, many, newVisitor } from '../setup-db';
import type { Reply } from '../../src/contracts';
import { book, settle } from '../../src/costs/budget';
import { takeDueTurn } from '../../src/labels/process';
import { allow } from '../../src/platform/limits';
import { getConversation, getTurn, setRating } from '../../src/platform/queries';
import { newSession, sessionHash } from '../../src/platform/session';
import { claimTurn, failTurn, finishTurn } from '../../src/platform/turns';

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
  return c.run;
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
  const run = await claimed(m);
  expect(await finishTurn(run, reply, 'Hi')).toBe(true);
  expect(await finishTurn(run, reply, 'Hi')).toBe(false);
  expect(await claimTurn(m)).toEqual({ state: 'done', turnId: run.turnId });
});
test('a server that ran out of time cannot save over the one that took over', async () => {
  const m = message(await newVisitor());
  const old = await claimed(m);
  await db().query(`update turn set runs_until = now() - interval '1 second'`);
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
      await failTurn(c.run, 'model_down');
    } else expect(c.state).toBe('gave_up');
  }
  expect(runs).toBe(3);
});
test('nobody can read, rate or write in another person’s chat', async () => {
  const [me, other] = [await newVisitor(), await newVisitor()];
  const m = message(me);
  const run = await claimed(m);
  await finishTurn(run, reply, 'Hi');
  expect(await getConversation(m.conversationId, other)).toBeNull();
  expect(await getTurn(run.turnId, other)).toBeNull();
  expect(await setRating(run.turnId, other, 'happy')).toBe(false);
  expect((await claimTurn({ ...message(other, m.conversationId) })).state).toBe('not_yours');
  expect((await getConversation(m.conversationId, me))?.turns).toHaveLength(1);
});
test('400 calls at once never pass the daily cap', async () => {
  const call = { pool: 'public' as const, stage: 'agent' as const, model: 'm', maxInput: 0, maxOutput: 0 };
  const booked = (await many(400, () => book(call, '2027-01-01', 10, 1000))).filter((id) => id !== null);
  expect(booked).toHaveLength(100);
  const usage = { input: 1, cached: 0, output: 1, thinking: 0 };
  await many(100, (i) => settle(booked[i], 4, usage, 1));
  await settle(booked[0], 999, usage, 1); // settling twice changes nothing
  const { rows } = await db().query('select sum(cost)::int as spent from model_call');
  expect(rows[0].spent).toBe(400);
  expect(await book(call, '2027-01-01', 601, 1000)).toBeNull();
  expect(await book(call, '2027-01-01', 600, 1000)).not.toBeNull(); // the room it freed can be used
});
test('rate limits hold under load, and count by weight', async () => {
  expect((await many(100, () => allow('a', 12, 60))).filter(Boolean)).toHaveLength(12);
  expect(await allow('b', 10, 60, 4)).toBe(true);
  expect(await allow('b', 10, 60, 4)).toBe(true);
  expect(await allow('b', 10, 60, 4)).toBe(false);
  expect(await allow('b', 10, 60, 2)).toBe(true);
});
test('a label waits for the next message, is taken once, and is given up after three tries', async () => {
  const visitor = await newVisitor();
  const chat = randomUUID();
  const first = await claimed(message(visitor, chat));
  await finishTurn(first, reply, 'Hi');
  expect(await takeDueTurn()).toBeUndefined(); // two quiet minutes have not passed
  await claimed(message(visitor, chat));
  const taken = (await many(10, () => takeDueTurn())).filter(Boolean);
  expect(taken.map((t) => [t!.id, t!.next_text])).toEqual([[first.turnId, 'hello']]);
  let tries = 1;
  for (let i = 0; i < 5; i++) {
    await db().query('update turn set label_after = now()'); // as if the server died
    if (await takeDueTurn()) tries++;
  }
  expect(tries).toBe(3);
});
test('deleting a visitor removes everything but unlinked cost rows', async () => {
  const visitor = await newVisitor();
  const m = message(visitor);
  const run = await claimed(m);
  await book(
    {
      pool: 'public',
      stage: 'agent',
      model: 'm',
      maxInput: 0,
      maxOutput: 0,
      turnId: run.turnId,
      conversationId: m.conversationId,
    },
    '2027-01-01',
    5,
    100,
  );
  await finishTurn(run, reply, 'Hi');
  await setRating(run.turnId, visitor, 'happy');
  await db().query('delete from visitor where id = $1', [visitor]);
  for (const table of ['conversation', 'turn', 'job_card'])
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
