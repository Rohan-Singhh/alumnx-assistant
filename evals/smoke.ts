// Walks through a running site the way a new visitor would, and checks each step.
// Usage: npm run smoke -- https://your-site.vercel.app
// Sends about ten messages, uses only a made-up resume, and deletes its data at the end.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Profile, StreamEvent, Turn } from '../src/contracts';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const fixtures = path.join(import.meta.dirname, '../tests/fixtures');
let failures = 0;
/** The stand-in follows fixed rules, so it can't be asked to understand. */
function checkModel(name: string, ok: unknown, detail: string) {
  if (health.demo) console.log(`skip  ${name}  (needs the real model)`);
  else check(name, ok, detail);
}
function check(name: string, ok: unknown, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

class Visitor {
  private cookie = '';
  chat = randomUUID();
  async open() {
    const page = await fetch(base);
    this.cookie = (page.headers.get('set-cookie') ?? '').split(';')[0];
    return page.status;
  }
  get = (url: string, init: RequestInit = {}) =>
    fetch(base + url, {
      ...init,
      redirect: 'manual',
      headers: { cookie: this.cookie, origin: base, ...init.headers },
    });
  read = async <T>(url: string) => (await this.get(url)).json() as Promise<T>;
  async send(text: string, file?: string): Promise<{ turn?: Turn; error?: string }> {
    const body = new FormData();
    body.set('conversationId', this.chat);
    body.set('clientMessageId', randomUUID());
    body.set('text', text);
    if (file) body.set('file', new File([fs.readFileSync(path.join(fixtures, file))], file));
    if (!health.demo) await new Promise((r) => setTimeout(r, 6000)); // the gateway allows 30 requests a minute
    const response = await this.get('/api/messages', { method: 'POST', body });
    const raw = (await response.text()).trim();
    if (!response.ok) return { error: JSON.parse(raw).message ?? String(response.status) };
    const last = JSON.parse(raw.split('\n').at(-1)!) as StreamEvent;
    return last.type === 'turn'
      ? { turn: last.turn }
      : { error: last.type === 'error' ? (last.message ?? last.code) : 'no reply' };
  }
}
const said = (r: { turn?: Turn; error?: string }) =>
  r.turn?.reply?.blocks.map((b) => b.text).join(' ') ?? `no reply: ${r.error ?? r.turn?.error?.code}`;

const health = await fetch(`${base}/api/health`).then((r) => r.json());
check('every setting is in place', health.ok, JSON.stringify(health));
console.log(
  health.demo
    ? '\nThis site runs on STAND-INS. What follows checks the wiring, not Gemini or the jobs portal.\n'
    : '\nThis site uses the real model and portal.\n',
);

const asha = new Visitor();
check('the page opens', (await asha.open()) === 200);
const plans = await asha.send('What do the two plans cost?');
check('gives both fees', /20,060/.test(said(plans)) && /25,000/.test(said(plans)), said(plans));
const cite = plans.turn?.reply?.blocks.flatMap((b) => ('cites' in b ? b.cites : []))[0];
const source =
  cite && (await asha.read<{ lines: { text: string }[] }>(`/api/source/${cite.doc}/${cite.section}`));
check(
  'the source opens and holds the quote',
  source?.lines
    .map((l) => l.text)
    .join('\n')
    .includes(cite!.text),
);
const second = await asha.send('What does the second one include?');
checkModel(
  'follows up on the second plan',
  /placement|mock|interview|referral/i.test(said(second)),
  said(second),
);
const refund = await asha.send('Can I get a refund if I drop out?');
check('admits there is no refund policy', refund.turn?.reply?.outcome === 'not_in_kb', said(refund));

const saved = await asha.read<{ turns: Turn[] }>(`/api/conversations/${asha.chat}`);
check('the chat is there after a reload', saved.turns.length === 3);
const stranger = new Visitor();
await stranger.open();
check('someone else cannot open it', (await stranger.get(`/api/conversations/${asha.chat}`)).status === 404);
check('and sees no chats', (await stranger.read<unknown[]>('/api/conversations')).length === 0);

const react = (await asha.send('React jobs in Pune')).turn?.reply;
const links = react?.jobs ?? [];
check(
  'finds React jobs',
  links.length > 0,
  `${links.length} found. No results proves nothing: try another role.`,
);
check(
  'all in Pune or remote',
  links.every((j) => /pune|remote/i.test(`${j.place} ${j.reasons.join()}`)),
);
if (links[0]) {
  const opened = await asha.get(`/api/jobs/${links[0].id}/open`);
  check('a job opens at the portal’s link', opened.status === 302, opened.headers.get('location') ?? '');
}

const read: string[] = [];
for (const file of ['digital.pdf', 'same-as-digital.docx']) {
  const { turn, error } = await asha.send('', file);
  const { resume } = await asha.read<Profile>('/api/me');
  check(`reads ${file}`, turn?.reply && resume?.skills.length, error ?? said({ turn }));
  read.push(JSON.stringify([[...(resume?.skills ?? [])].sort(), resume?.years]));
  console.log(`      skills: ${resume?.skills.join(', ')}`);
  console.log(`      years: ${resume?.years}, education: ${resume?.education.join('; ') || 'none'}`);
}
check('both files give the same profile', read[0] === read[1]);
const remote = (await asha.send('only remote ones')).turn?.reply;
check('filters without another upload', remote && !remote.askForResume, remote?.blocks[0]?.text);
check(
  'and every job is remote',
  remote?.jobs.every((j) => j.reasons.includes('Remote')),
);
const scan = await asha.send('', 'scan.pdf');
check(
  'explains what to do with a scan',
  /scan/i.test(scan.error ?? '') && /send/i.test(scan.error ?? ''),
  scan.error,
);

check('deletes everything on request', (await asha.get('/api/me', { method: 'DELETE' })).ok);
check('and the chat is gone', (await asha.get(`/api/conversations/${asha.chat}`)).status === 404);
console.log(`\n${failures ? `${failures} failed` : 'All passed'}${health.demo ? ', on stand-ins' : ''}.`);
process.exitCode = failures ? 1 : 0;
