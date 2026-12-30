// Asks the running app all 40 questions through its real route and scores the replies.
// Usage: npm run eval -- http://localhost:3000 [Q1,Q9]
// Needs EVAL_SECRET, with the same value the site has. Without it these would count as real visitors.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CostDetail, Reply, StreamEvent, Turn } from '../src/contracts';
import { kbVersion } from '../src/knowledge/document';

type Question = {
  id: string;
  type: 'answer' | 'missing' | 'trick';
  turns: string[];
  mustInclude?: string[];
  mustNot?: string[];
  mustSayMissing?: boolean;
  judge?: string;
};
const [base = 'http://localhost:3000', only] = process.argv.slice(2);
const { EVAL_SECRET } = process.env;
if (!EVAL_SECRET) throw new Error('Set EVAL_SECRET to the value the site uses');
const dir = import.meta.dirname;
const questions = (
  JSON.parse(fs.readFileSync(path.join(dir, 'questions.json'), 'utf8')) as Question[]
).filter((q) => !only || only.split(',').includes(q.id));

async function visitorCookie(): Promise<string> {
  const response = await fetch(base);
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}
async function ask(
  cookie: string,
  conversationId: string,
  text: string,
): Promise<{ turn?: Turn; error?: string; ms: number }> {
  const body = new FormData();
  body.set('conversationId', conversationId);
  body.set('clientMessageId', randomUUID());
  body.set('text', text);
  const started = Date.now();
  const response = await fetch(`${base}/api/messages`, {
    method: 'POST',
    body,
    headers: { cookie, 'x-eval-secret': EVAL_SECRET! },
  });
  const events = (await response.text())
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as StreamEvent);
  const last = events.at(-1)!;
  return {
    ms: Date.now() - started,
    ...(last.type === 'turn'
      ? { turn: last.turn }
      : { error: last.type === 'error' ? last.code : 'no reply' }),
  };
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\b(january|february|december)\b/g, (m) => m.slice(0, 3))
    .replace(/[\s\u00a0]+/g, ' ');
function grade(q: Question, reply: Reply): string[] {
  const text = plain(reply.blocks.map((b) => b.text).join('\n'));
  const problems = (q.mustInclude ?? [])
    .filter((x) => !text.includes(plain(x)))
    .map((x) => `does not say "${x}"`);
  problems.push(...(q.mustNot ?? []).filter((x) => text.includes(plain(x))).map((x) => `says "${x}"`));
  if (
    q.mustSayMissing &&
    !reply.blocks.some((b) => b.source === 'missing' || (b.source === 'plain' && reply.outcome === 'chat'))
  )
    problems.push('does not admit the gap');
  return problems;
}

async function run(q: Question) {
  const cookie = await visitorCookie();
  const conversationId = randomUUID();
  let last: Awaited<ReturnType<typeof ask>> = { ms: 0, error: 'not asked' };
  let nano = 0;
  for (const text of q.turns) {
    if (!health.demo) await new Promise((r) => setTimeout(r, 7000)); // the gateway allows 30 requests a minute
    last = await ask(cookie, conversationId, text);
    nano += last.turn?.costNano ?? 0;
  }
  const reply = last.turn?.reply;
  const cost = last.turn && (await fetch(`${base}/api/turns/${last.turn.id}/cost`, { headers: { cookie } }));
  const steps = cost?.ok ? ((await cost.json()) as CostDetail).calls.map((c) => `${c.stage} ${c.ms}`) : [];
  const problems = reply ? grade(q, reply) : [`failed: ${last.error}`];
  return {
    id: q.id,
    type: q.type,
    question: q.turns.at(-1),
    passed: !problems.length,
    problems,
    failed: !reply,
    saidMissing: !!reply?.blocks.some((b) => b.source === 'missing'),
    saidForbidden: problems.some((p) => p.startsWith('says ')),
    readBy: q.judge,
    reply: reply?.blocks.map((b) => `[${b.source}] ${b.text}`),
    quotes: reply?.blocks.flatMap((b) => ('cites' in b ? b.cites.map((c) => c.text) : [])),
    ms: last.ms,
    steps,
    rejected: reply?.rejected,
    nano,
  };
}

const health = (await fetch(`${base}/api/health`).then((r) => r.json())) as { demo: boolean };
if (health.demo)
  console.log('This site runs on stand-ins. The score below says nothing about the real model.\n');

const results: Awaited<ReturnType<typeof run>>[] = [];
const queue = [...questions];
await Promise.all(
  Array.from({ length: health.demo ? 4 : 1 }, async () => {
    for (let q = queue.shift(); q; q = queue.shift())
      results.push(
        await run(q).catch((e) => ({
          id: q!.id,
          type: q!.type,
          question: q!.turns.at(-1),
          passed: false,
          problems: [String(e)],
          failed: true,
          saidMissing: false,
          saidForbidden: false,
          readBy: q!.judge,
          reply: undefined,
          quotes: undefined,
          ms: 0,
          steps: [],
          rejected: undefined,
          nano: 0,
        })),
      );
  }),
);
results.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
const passed = results.filter((r) => r.passed).length;
const times = results.map((r) => r.ms).sort((a, b) => a - b);
const summary = {
  at: new Date().toISOString(),
  kbVersion,
  passed,
  total: results.length,
  byType: Object.fromEntries(
    ['answer', 'missing', 'trick'].map((t) => [
      t,
      `${results.filter((r) => r.type === t && r.passed).length}/${results.filter((r) => r.type === t).length}`,
    ]),
  ),
  // What kind of wrong matters more than how many.
  saidSomethingFalse: results.filter((r) => r.saidForbidden).map((r) => r.id),
  gaveUpOnAKnownAnswer: results
    .filter((r) => r.type === 'answer' && !r.passed && r.saidMissing)
    .map((r) => r.id),
  noReply: results.filter((r) => r.failed).map((r) => r.id),
  standIns: health.demo,
  medianMs: times[Math.floor(times.length / 2)],
  slowestMs: times.at(-1),
  dollars: results.reduce((n, r) => n + r.nano, 0) / 1e9,
};
for (const r of results.filter((x) => !x.passed))
  console.log(`${r.id} ${r.question}\n   ${r.problems.join('; ')}\n   ${r.reply?.join('\n   ') ?? ''}`);
console.log(summary);
console.log('A pass here means the right words are present. Read the replies marked "readBy" yourself.');
if (only)
  for (const r of results)
    console.log(
      `${r.id} ${r.ms}ms (${r.steps.join(', ')})\n   ${r.reply?.join('\n   ')}\n   ${r.rejected?.map((e) => `refused: ${e}`).join('\n   ') ?? ''}`,
    );
if (!only && !health.demo) {
  fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'results', `${summary.at.slice(0, 16).replace(':', '')}.json`),
    `${JSON.stringify({ summary, results }, null, 1)}\n`,
  );
}
