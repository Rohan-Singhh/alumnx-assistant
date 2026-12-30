// One test for each problem found when the code was reviewed.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { clear, db, newVisitor } from '../setup-db';
import * as gemini from '../fakes/gemini';
import * as portal from '../fakes/portal';
import { withBudget } from '../../src/costs/budget';
import { loadDashboard } from '../../src/dashboard/load';
import { SAMPLE_RESUME } from '../../src/jobs/sample';
import { labelDueTurns } from '../../src/labels/process';
import { AppError } from '../../src/platform/errors';
import { checkHealth } from '../../src/platform/health';
import { getTurn } from '../../src/platform/queries';
import { runTurn } from '../../src/platform/run-turn';
import { claimTurn } from '../../src/platform/turns';

let stop: (() => void)[] = [];
beforeAll(async () => {
  const [g, p] = await Promise.all([gemini.startGemini(), portal.startPortal()]);
  process.env.GEMINI_BASE_URL = g.url;
  process.env.ALUMNX_MCP_URL = p.url;
  stop = [g.close, p.close];
});
afterAll(async () => {
  stop.forEach((s) => s());
  await db().end();
});
let visitorId: string;
beforeEach(async () => {
  await clear();
  gemini.script.length = 0;
  portal.reset();
  visitorId = await newVisitor();
});

async function send(text: string, resumeText?: string) {
  const conversationId = randomUUID();
  const claim = await claimTurn({ visitorId, conversationId, clientMessageId: randomUUID(), text });
  if (claim.state !== 'run') throw new Error(claim.state);
  const result = await runTurn({
    run: claim.run,
    visitorId,
    conversationId,
    text,
    resumeText,
    pool: 'public',
    onStage: () => {},
  });
  return { result, reply: (await getTurn(claim.run.turnId, visitorId))!.reply };
}

test('a file that is not a resume never reaches the portal', async () => {
  const { result } = await send(
    '',
    'Pathology report. Patient: a made-up name. Haemoglobin 13.2, all values within the normal range.',
  );
  expect(result).toMatchObject({
    ok: false,
    code: 'bad_file',
    message: expect.stringMatching(/look like a resume/),
  });
  expect(portal.calls).toEqual([]);
});

test('a new resume never inherits the last one’s skills', async () => {
  await send('', SAMPLE_RESUME);
  await db().query('delete from portal_cache');
  portal.state.down = true;
  await send('', 'EXPERIENCE\nJava Developer, Example Works\nJan 2024 - Present\nSKILLS\nJava, Excel');
  portal.state.down = false;
  const { reply } = await send('only remote ones');
  expect(reply!.jobs.flatMap((j) => j.matched)).not.toContain('React');
  expect(reply!.jobs.flatMap((j) => j.matched)).not.toContain('TypeScript');
});

test('old portal results keep their real age, and are not reused once the portal is back', async () => {
  await send('', SAMPLE_RESUME);
  await db().query(`update portal_cache set fetched_at = now() - interval '40 hours'`);
  portal.state.down = true;
  const { reply } = await send('', SAMPLE_RESUME);
  const hoursOld = (Date.now() - new Date(reply!.jobsSavedAt!).getTime()) / 3_600_000;
  expect(hoursOld).toBeGreaterThan(39);
  portal.state.down = false;
  expect((await send('only remote ones')).reply!.jobsSavedAt).toBeUndefined();
});

test('the public dashboard never shows words from someone’s message', async () => {
  const say = (topic: string) => [
    { functionCall: { name: 'reply', args: { lang: 'en', blocks: [{ source: 'missing', topic }] } } },
  ];
  // The first is asked twice, because an unknown topic gets a second look.
  const unknown = say('priya sharma leave from tcs');
  gemini.script.push(unknown, unknown, say('refund policy'), say('refunds'));
  for (let i = 0; i < 3; i++) await send('a question');
  const seen = await loadDashboard('week', await newVisitor());
  expect(JSON.stringify(seen)).not.toMatch(/priya/i);
  expect(seen.notAnswered).toEqual([
    { topic: 'Refunds and cancellation', count: 2 },
    { topic: 'Something else', count: 1 },
  ]);
});

test('labels survive an empty budget and an outage', async () => {
  await send('What does Standard cost?');
  const due = () => db().query(`update turn set label_after = now()`);
  process.env.DAILY_BUDGET_USD = '0.0000001';
  for (let i = 0; i < 4; i++) {
    await due();
    expect(await labelDueTurns(1)).toBe(0);
  }
  delete process.env.DAILY_BUDGET_USD;
  await due();
  expect(await labelDueTurns(1)).toBe(1);
});

test('a database error while saving a cost does not make the call free', async () => {
  const query = db().query.bind(db());
  const call = {
    pool: 'public' as const,
    stage: 'agent' as const,
    model: 'gemini-3.1-flash-lite',
    maxInput: 9000,
    maxOutput: 1000,
  };
  const usage = { input: 9000, cached: 0, output: 1000, thinking: 0 };
  const spy = vi
    .spyOn(db(), 'query')
    .mockImplementation(((sql: string, args: unknown[]) =>
      sql.includes('set cost = $2') ? Promise.reject(new Error('blip')) : query(sql, args)) as never);
  await expect(withBudget(call, async () => ({ value: 1, usage }))).rejects.toThrow('blip');
  spy.mockRestore();
  expect(
    (await db().query('select sum(coalesce(cost, worst_cost))::int as held from model_call')).rows[0].held,
  ).toBeGreaterThan(0);
});
test('a call that timed out is counted at its worst case', async () => {
  const call = {
    pool: 'public' as const,
    stage: 'agent' as const,
    model: 'gemini-3.1-flash-lite',
    maxInput: 100,
    maxOutput: 100,
  };
  await expect(withBudget(call, () => Promise.reject(new AppError('deadline')))).rejects.toThrow();
  expect((await db().query('select cost > 0 as counted from model_call')).rows[0]).toEqual({ counted: true });
});

test('health reports a missing setting instead of crashing or saying all is well', async () => {
  // Alumnx's gateway is a custom address too, so the address alone doesn't make it a demo.
  expect(await checkHealth()).toMatchObject({ ok: true, demo: false });
  const secret = process.env.SESSION_SECRET;
  delete process.env.SESSION_SECRET;
  expect(await checkHealth()).toMatchObject({ ok: false, sessions: false, database: true });
  process.env.SESSION_SECRET = secret;
});
