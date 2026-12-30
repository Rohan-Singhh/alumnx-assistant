// Three made-up people against one awkward list of jobs. The stand-in for the model follows fixed rules,
// so this tests what the code decides: filters, repeats, order and groups. It says nothing about the real model.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { clear, db, newVisitor } from '../setup-db';
import * as gemini from '../fakes/gemini';
import * as portal from '../fakes/portal';
import type { JobCard } from '../../src/contracts';
import { loadProfile } from '../../src/agent/context';
import { matchNewResume, matchSavedResume, searchJobs, type JobsContext } from '../../src/jobs/match';
import list from '../fixtures/profile-jobs.json';
import people from '../../evals/profiles.json';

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
  portal.reset();
  portal.state.jobs = list;
  visitorId = await newVisitor();
});
const context = async (): Promise<JobsContext> => ({
  visitorId,
  profile: await loadProfile(visitorId),
  nextRef: 1,
  spender: { pool: 'public' },
  signal: AbortSignal.timeout(10_000),
  onStage: () => {},
});
const match = async (resume: string) => matchNewResume(resume, await context());
const names = (jobs: JobCard[]) => jobs.map((j) => `${j.title}, ${j.company}`);
const idOf = (job: JobCard) => Number(job.url.match(/(\d+)$/)![1]);

function checkAll(jobs: JobCard[]) {
  expect(new Set(jobs.map((j) => j.url)).size).toBe(jobs.length);
  expect(new Set(names(jobs)).size).toBe(jobs.length);
  for (const job of jobs) expect(list.some((l) => l.url === job.url)).toBe(true);
  const totals = jobs.flatMap((j) => (j.score ? [j.score.total] : []));
  expect(totals).toEqual([...totals].sort((a, b) => b - a));
}

test('a fresher who knows React', async () => {
  const { jobs, close, removed } = await match(people.fresher);
  checkAll(jobs);
  expect(names(jobs)).toEqual([
    'Junior React Developer, Neem Studio',
    'React Developer, Tulsi Apps',
    'React Developer, Vague Corp',
  ]);
  expect(jobs.map((j) => !!j.unscored)).toEqual([false, false, true]);
  expect(close).toBe(false);
  expect(removed).toEqual(
    expect.arrayContaining([
      { reason: 'without a link', count: 1 },
      { reason: 'outside India', count: 1 },
    ]),
  );
});
test('an experienced backend engineer, with two jobs that overlap', async () => {
  const { jobs } = await match(people.backend);
  checkAll(jobs);
  const profile = await loadProfile(visitorId);
  expect(profile.resume!.years).toBeCloseTo(new Date().getFullYear() + new Date().getMonth() / 12 - 2019, 0);
  expect(names(jobs)[0]).toBe('Backend Engineer, Peepal Cloud');
  expect(names(jobs)).not.toContain('Principal Backend Engineer, Banyan Systems'); // asks for 12 years
});
test('an accountant moving into data', async () => {
  const { jobs } = await match(people.switcher);
  checkAll(jobs);
  expect(names(jobs)[0]).toBe('Data Analyst, Kokum Retail');
  expect(jobs[0].missing).toContain('Python');
});
test('a resume with no qualifications or dates still works, as no experience', async () => {
  await match('SKILLS\nReact, TypeScript');
  const { resume } = await loadProfile(visitorId);
  expect(resume!.years).toBe(0);
  expect(resume!.city).toBeUndefined();
});

test('"only remote" never shows an office job, or one that does not say', async () => {
  await match(people.backend);
  const { jobs } = await matchSavedResume({ mode: 'remote' }, await context());
  checkAll(jobs);
  expect(jobs.length).toBeGreaterThan(0);
  for (const job of jobs) expect(list.find((l) => l.id === idOf(job))!.location).toBe('Remote, India');
});
test('a city is a condition in both kinds of search', async () => {
  await match(people.fresher);
  const byResume = await matchSavedResume({ city: 'Pune' }, await context());
  const byWord = await searchJobs({ keyword: 'React', city: 'Pune' }, await context());
  for (const { jobs } of [byResume, byWord]) {
    checkAll(jobs);
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) expect(job.place).toMatch(/Pune|Remote/);
  }
  expect(byWord.jobs[0].place).toMatch(/Pune/);
  const nowhere = await searchJobs({ keyword: 'React', city: 'Kochi', mode: 'office' }, await context());
  expect(nowhere.jobs).toEqual([]);
  expect(nowhere.text).toMatch(/No office jobs for “React” in Kochi right now.*widen/);
});
