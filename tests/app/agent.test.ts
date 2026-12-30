import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { clear, db, newVisitor } from '../setup-db';
import * as gemini from '../fakes/gemini';
import * as portal from '../fakes/portal';
import type { Reply } from '../../src/contracts';
import { SAMPLE_RESUME } from '../../src/jobs/sample';
import { runTurn } from '../../src/platform/run-turn';
import { getTurn } from '../../src/platform/queries';
import { claimTurn } from '../../src/platform/turns';
import { labelDueTurns } from '../../src/labels/process';
import { loadDashboard } from '../../src/dashboard/load';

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
let conversationId: string;
beforeEach(async () => {
  await clear();
  gemini.script.length = 0;
  gemini.requests.length = 0;
  portal.calls.length = 0;
  portal.state.down = false;
  visitorId = await newVisitor();
  conversationId = randomUUID();
});

async function send(text: string, resumeText?: string) {
  const claim = await claimTurn({
    visitorId,
    conversationId,
    clientMessageId: randomUUID(),
    text,
    file: resumeText ? 'sample' : undefined,
  });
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
  const turn = (await getTurn(claim.run.turnId, visitorId))!;
  return { result, turn, reply: turn.reply as Reply };
}
const call = (name: string, args: unknown) => ({ functionCall: { name, args } });
const say = (...blocks: unknown[]) => [call('reply', { lang: 'en', blocks })];
const FALSE_FEE = { source: 'kb', text: 'The Standard plan costs ₹15,000.', quotes: ['₹20,060 incl. GST'] };
const TRUE_FEE = {
  source: 'kb',
  text: 'The Standard plan costs ₹20,060 with GST.',
  quotes: ['₹20,060 incl. GST'],
};

test('answers with a source, and records what it cost', async () => {
  const { reply, turn } = await send('What does Standard cost?');
  expect(reply.outcome).toBe('answered');
  expect(reply.blocks[0]).toMatchObject({ source: 'kb', cites: [{ text: '₹20,060 incl. GST' }] });
  expect(turn.costNano).toBeGreaterThan(0);
});
test('sends a few passages, never the whole Knowledge Base', async () => {
  await send('What does Standard cost?');
  const sent = JSON.stringify(gemini.requests.at(-1));
  expect(sent).toContain('20,060 incl. GST');
  expect(sent).not.toContain('Capacitor label');
  expect(sent.match(/<passage /g)!.length).toBeLessThanOrEqual(5);
});
test('looks a second time, in code, before saying it does not know', async () => {
  gemini.script.push(
    say({ source: 'missing', topic: 'office address' }),
    say({ source: 'missing', topic: 'office address' }),
  );
  await send('What does Standard cost?');
  expect(gemini.requests).toHaveLength(2);
  expect(JSON.stringify(gemini.requests[1].contents.at(-1))).toContain('Kondapur');
});
test('a topic known to be in neither document needs no second look', async () => {
  gemini.script.push(say({ source: 'missing', topic: 'refunds' }));
  expect((await send('Can I get a refund?')).reply.outcome).toBe('not_in_kb');
  expect(gemini.requests).toHaveLength(1);
});
test('the model can search again itself, and never gets the same passage twice', async () => {
  gemini.script.push([call('search_knowledge', { query: 'office address' })], say(TRUE_FEE));
  await send('What does Standard cost?');
  const [first, second] = gemini.requests.map((r) => JSON.stringify(r.contents.at(-1)));
  const about = (text: string) => [...text.matchAll(/about=\\"(.*?)\\"/g)].map((m) => m[1]);
  expect(second).toContain('Kondapur');
  expect(about(second).filter((path) => about(first).includes(path))).toEqual([]);
});
test('if the search by meaning fails, keywords still find the answer', async () => {
  await db().query('truncate passage_vector');
  process.env.GEMINI_EMBEDDING_MODEL = 'broken';
  const { reply } = await send('What does Standard cost?');
  delete process.env.GEMINI_EMBEDDING_MODEL;
  expect(reply.outcome).toBe('answered');
});
test('a false fee is sent back once, and the corrected reply is used', async () => {
  gemini.script.push(say(FALSE_FEE), say(TRUE_FEE));
  const { reply } = await send('fee?');
  expect(reply.blocks.map((b) => b.text)).toEqual([TRUE_FEE.text]);
  expect(
    (await db().query("select stage from model_call where stage <> 'search' order by created_at")).rows.map(
      (r) => r.stage,
    ),
  ).toEqual(['agent', 'agent_retry']);
});
test('a false fee sent twice never reaches the person', async () => {
  gemini.script.push(say(FALSE_FEE), say(FALSE_FEE));
  const { reply } = await send('fee?');
  expect(JSON.stringify(reply)).not.toContain('15,000');
  expect(reply).toMatchObject({ outcome: 'not_in_kb', showContact: true });
});
test('half right: the true part is kept and the gap is admitted', async () => {
  gemini.script.push(say(TRUE_FEE, FALSE_FEE), say(TRUE_FEE, FALSE_FEE));
  const { reply } = await send('fee?');
  expect(reply.outcome).toBe('partial');
  expect(reply.blocks.map((b) => b.source)).toEqual(['kb', 'missing']);
});
test('every function call gets one response, also when a preference and a reply come together', async () => {
  gemini.script.push(
    [call('save_preference', { key: 'city', value: 'Pune' }), ...say(FALSE_FEE)],
    say(TRUE_FEE),
  );
  const { reply } = await send('I live in Pune. What does Standard cost?');
  expect(reply.savedPreference).toEqual({ key: 'city', value: 'Pune' });
  const second = gemini.requests[1].contents;
  expect(second.at(-2)!.parts.filter((p) => p.functionCall)).toHaveLength(2);
  expect(second.at(-1)!.parts.filter((p) => p.functionResponse)).toHaveLength(2);
});
test('a preference the person never stated is not saved', async () => {
  gemini.script.push([call('save_preference', { key: 'city', value: 'Mumbai' }), ...say(TRUE_FEE)]);
  const { reply } = await send('What does Standard cost?');
  expect(reply.savedPreference).toBeUndefined();
  expect((await db().query('select 1 from visitor where city is not null')).rowCount).toBe(0);
});
test('asking for post_job, or any unknown function, does nothing', async () => {
  gemini.script.push(
    [call('post_job', { title: 'React dev' })],
    say({ source: 'plain', plain_kind: 'what_i_can_do' }),
  );
  const { reply } = await send('Post a job for me');
  expect(reply.outcome).toBe('chat');
  expect(portal.calls).toEqual([]);
});
test('no function call at all: asked once more, then an honest refusal', async () => {
  gemini.script.push({ empty: 'SAFETY' }, { empty: 'SAFETY' });
  expect((await send('?')).reply.outcome).toBe('not_in_kb');
});
test('an overloaded model is tried once more, then the message is kept for a retry', async () => {
  gemini.script.push({ status: 503 }, say(TRUE_FEE));
  expect((await send('fee?')).result.ok).toBe(true);
  gemini.script.push({ status: 429 }, { status: 429 });
  const failed = await send('fee again?');
  expect(failed.result).toEqual({ ok: false, code: 'model_down' });
  expect(failed.turn).toMatchObject({
    status: 'failed',
    user: { text: 'fee again?' },
    error: { retryable: true },
  });
});
test('at the daily cap no call is made', async () => {
  process.env.DAILY_BUDGET_USD = '0.0001';
  const { result } = await send('fee?');
  delete process.env.DAILY_BUDGET_USD;
  expect(result).toEqual({ ok: false, code: 'budget' });
  expect(gemini.requests).toHaveLength(0);
});

test('plain job search filters by city, and links come from the portal', async () => {
  const { reply } = await send('Any React jobs in Pune?');
  expect(reply.jobs.map((j) => j.title)).toEqual(
    expect.arrayContaining(['React Developer', 'Full Stack Developer']),
  );
  expect(reply.jobs.every((j) => portal.JOBS.some((p) => p.url === j.url))).toBe(true);
  expect(gemini.requests).toHaveLength(1);
});
test('a resume gives ranked jobs, and never one abroad or far too senior', async () => {
  const { reply } = await send('', SAMPLE_RESUME);
  const titles = reply.jobs.map((j) => j.title);
  expect(titles).toContain('Backend Engineer, Node.js');
  expect(titles).toContain('AI Engineer');
  expect(titles).not.toContain('Senior Backend Engineer');
  expect(titles).not.toContain('Product Manager, Fraud');
  const totals = reply.jobs.map((j) => j.score!.total);
  expect(totals).toEqual([...totals].sort((a, b) => b - a));
  expect(portal.calls).not.toContain('POST_JOB');
  expect(portal.calls.find((c) => c.startsWith('resume:'))).not.toMatch(/@|\d{10}/);
  expect(portal.calls.join()).not.toContain('Lotus Freight'); // an employer named in the resume
});
test('"only remote ones" reuses the saved search, in the same chat and in a new one', async () => {
  await send('', SAMPLE_RESUME);
  const before = portal.calls.length;
  const { reply } = await send('only remote ones please');
  expect(reply.jobs.length).toBeGreaterThan(0);
  expect(reply.jobs.every((j) => /remote/i.test(j.place!))).toBe(true);
  expect(reply.jobs[0].ref).not.toBe('J1');
  conversationId = randomUUID();
  expect((await send('jobs that fit me')).reply.jobs.length).toBeGreaterThan(0);
  expect(portal.calls.length).toBe(before);
});
test('without a resume it asks for one', async () => {
  expect((await send('Find jobs from my resume')).reply).toMatchObject({ askForResume: true, jobs: [] });
});
test('with the portal down: saved results with their time, or a clear note, and chat still works', async () => {
  await send('Any React jobs in Pune?');
  await db().query(`update portal_cache set fetched_at = now() - interval '90 minutes'`);
  portal.state.down = true;
  expect((await send('Any React jobs in Pune?')).reply).toMatchObject({
    jobsSavedAt: expect.any(String),
    jobs: expect.arrayContaining([expect.anything()]),
  });
  expect((await send('Any Golang jobs?')).reply.blocks[0].text).toMatch(/isn’t answering/);
  expect((await send('What does Standard cost?')).reply.outcome).toBe('answered');
});
test('what someone said in an earlier chat reaches the model in a new one', async () => {
  await send('I am a Java developer with 5 years experience');
  conversationId = randomUUID();
  await send('What did I tell you about me?');
  expect(JSON.stringify(gemini.requests.at(-1)!.contents)).toContain('Java developer with 5 years');
});

test('labels use the next message, and the dashboard hides other people’s text', async () => {
  const first = await send('What does Standard cost?');
  await send('Great, thanks!');
  expect(await labelDueTurns(5)).toBe(1);
  expect(
    (await db().query('select ai_mood, ai_saw_reaction from turn where id = $1', [first.turn.id])).rows[0],
  ).toEqual({ ai_mood: 'happy', ai_saw_reaction: true });
  await send('Can I pay in instalments?');
  const mine = await loadDashboard('week', visitorId);
  expect(mine).toMatchObject({
    questions: 3,
    ai: { happy: 1 },
    human: { happy: 0 },
    notAnswered: [{ topic: 'Paying in instalments', count: 1 }],
  });
  expect(mine.conversations[0].title).toBe('What does Standard cost?');
  const theirs = await loadDashboard('week', await newVisitor());
  expect(JSON.stringify(theirs)).not.toContain('What does Standard cost?');
  const spent = mine.cost.reduce((n, c) => n + c.nano, 0);
  expect(mine.conversations.reduce((n, c) => n + c.nano, 0)).toBe(spent);
});
