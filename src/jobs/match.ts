// The five fixed steps from a resume to a short list: read, search, filter, compare, rank.
import { randomUUID } from 'node:crypto';
import type { Spender } from '../costs/budget';
import type { JobCard, Profile, Reply, Resume, Stage, WorkMode } from '../contracts';
import { db } from '../platform/db';
import { compareJobs } from './compare';
import { cityOf, parseLevel, parsePlace } from './fields';
import { searchByKeyword, searchByResume, type Found } from './portal';
import { rank, REASONS, whyNot, type Ranked, type Reason } from './rank';
import { normal, readResume } from './read';
import type { Compared, Job, Wants } from './types';

export type JobsContext = {
  visitorId: string; profile: Profile; nextRef: number; spender: Spender; signal: AbortSignal; onStage: (stage: Stage) => void;
};
export type Filters = { keyword?: string; city?: string; mode?: WorkMode; role?: string };
/** Everything about jobs in a reply. The wording is written here, in code, from counts we know are right. */
export type JobsReply = Pick<Reply, 'jobs' | 'close' | 'removed' | 'jobsSavedAt' | 'askForResume'> & { text: string; found: boolean };

const COMPARE_AT_MOST = 12;
const FEW_SKILLS = 'The post lists few skills, so I’m going by the role';
const NO_SCORE = { skills: 0, level: 0, role: 0, city: 0, total: 0 };

/** A new resume: read it, remember the profile, search, and rank. */
export async function matchNewResume(resumeText: string, ctx: JobsContext): Promise<JobsReply> {
  ctx.onStage('reading');
  // The portal's own resume search needs only the text, so it starts while the model is still reading.
  const portalSearch = searchByResume(resumeText, ctx.visitorId);
  portalSearch.catch(() => {});
  const { resume, searches } = await readResume(resumeText, ctx.spender, ctx.signal);
  await db().query(
    `insert into profile (visitor_id, resume) values ($1, $2) on conflict (visitor_id) do update set resume = excluded.resume, updated_at = now()`,
    [ctx.visitorId, JSON.stringify({ ...resume, searches })]);
  ctx.profile.resume = resume;
  ctx.onStage('searching');
  const results = await Promise.all([portalSearch, ...withRole(searches, ctx.profile.targetRole).map(searchByKeyword)]);
  return shortlist(await savePool(results, ctx), resume, {}, ctx);
}

/** The saved resume, with new filters. Reuses the last search when it is recent enough. */
export async function matchSavedResume(filters: Filters, ctx: JobsContext): Promise<JobsReply> {
  const resume = ctx.profile.resume as (Resume & { searches?: string[] }) | undefined;
  if (!resume) {
    return { text: 'Send me your resume as a PDF or Word file and I’ll look for jobs that fit. Not ready to share yours? Try it with a made-up one.', jobs: [], askForResume: true, found: false };
  }
  const { rows: [saved] } = await db().query(
    `select jobs, from_cache, fetched_at from job_pool where visitor_id = $1 and fetched_at > now() - interval '24 hours'`, [ctx.visitorId]);
  const newRole = filters.role && !resume.searches?.some((s) => normal(s) === normal(filters.role!));
  if (saved && !newRole) return shortlist({ jobs: saved.jobs, savedAt: saved.from_cache ? saved.fetched_at.toISOString() : undefined, down: false }, resume, filters, ctx);
  ctx.onStage('searching');
  const text = `${resume.titles.join(', ')}\nSkills: ${resume.skills.join(', ')}\nExperience: ${resume.years} years`;
  const searches = withRole(resume.searches ?? resume.titles, filters.role ?? ctx.profile.targetRole);
  const results = await Promise.all([searchByResume(text, ctx.visitorId), ...searches.map(searchByKeyword)]);
  return shortlist(await savePool(results, ctx), resume, filters, ctx);
}

const withRole = (searches: string[], role?: string) =>
  [...new Set([...(role ? [role.toLowerCase()] : []), ...searches.map((s) => s.toLowerCase())])].slice(0, 5);

type Pool = { jobs: Compared[]; savedAt?: string; down: boolean };

async function savePool(results: Found[], ctx: JobsContext): Promise<Pool> {
  const byLink = new Map<string, Job>();
  for (const result of results) {
    if (result.status === 'down') continue;
    for (const job of result.jobs) {
      const key = job.url ?? normal(`${job.title}${job.company ?? ''}`);
      const known = byLink.get(key);
      if (!known || (job.description?.length ?? 0) > (known.description?.length ?? 0)) byLink.set(key, job);
    }
  }
  const twins = new Map([...byLink.values()].map((j) => [normal(`${j.title}${j.company ?? ''}${j.location ?? ''}`), j]));
  const jobs = [...twins.values()].slice(0, 120);
  const savedAt = results.flatMap((r) => (r.status === 'saved' ? [r.savedAt] : [])).sort()[0];
  const down = results.every((r) => r.status === 'down');
  if (jobs.length) await storePool(ctx.visitorId, jobs, !!savedAt);
  return { jobs, savedAt, down };
}
const storePool = (visitorId: string, jobs: Compared[], fromCache: boolean) => db().query(
  `insert into job_pool (visitor_id, jobs, from_cache) values ($1, $2, $3)
   on conflict (visitor_id) do update set jobs = excluded.jobs, from_cache = excluded.from_cache, fetched_at = now()`,
  [visitorId, JSON.stringify(jobs), fromCache]);

async function shortlist(pool: Pool, resume: Resume, filters: Filters, ctx: JobsContext): Promise<JobsReply> {
  if (pool.down) return portalDown(ctx.profile.resume ? 'I’ve saved your profile, so you won’t need to send your resume again.' : undefined);
  ctx.onStage('filtering');
  const wants = wantsFrom(filters, ctx.profile);
  const removed = new Map<Reason, number>();
  const count = (reason: Reason, n = 1) => { if (n) removed.set(reason, (removed.get(reason) ?? 0) + n); };
  const possible = pool.jobs.filter((job) => {
    const reason = whyNot(job, resume.years, wants);
    if (reason) count(reason);
    return !reason;
  });
  const promising = possible.sort((a, b) => overlap(b, resume, wants) - overlap(a, resume, wants)).slice(0, COMPARE_AT_MOST);
  count('weak_fit', possible.length - promising.length);

  const waiting = promising.filter((j) => !j.needs);
  if (waiting.length) {
    ctx.onStage('comparing');
    const done = new Map((await compareJobs(waiting, resume, wants.role, ctx.spender, ctx.signal)).map((j) => [j.url, j]));
    for (const list of [promising, pool.jobs]) list.forEach((j, i) => { if (done.has(j.url)) list[i] = done.get(j.url)!; });
    await db().query('update job_pool set jobs = $2 where visitor_id = $1', [ctx.visitorId, JSON.stringify(pool.jobs)]);
  }
  const { top, close, weak } = rank(promising, resume, wants);
  count('weak_fit', weak - close.length);
  const shown = top.length ? top : close;
  return {
    text: lead(top.length, close.length, pool.jobs.length, wants),
    jobs: shown.map((r, i) => card(r, resume, `J${ctx.nextRef + i}`)),
    close: !top.length && close.length > 0,
    removed: [...removed].sort((a, b) => b[1] - a[1]).map(([reason, n]) => ({ reason: REASONS[reason], count: n })),
    jobsSavedAt: pool.savedAt,
    found: shown.length > 0,
  };
}

function wantsFrom(filters: Filters, profile: Profile): Wants {
  const city = filters.city ? cityOf(filters.city) ?? filters.city : filters.mode === 'remote' ? undefined : profile.city;
  return { cities: city && !/^any/i.test(city) ? [city] : [], mode: filters.mode ?? profile.workMode, role: filters.role ?? profile.targetRole };
}
/** A cheap first guess at fit, only used to choose which twelve jobs are worth comparing properly. */
function overlap(job: Job, resume: Resume, wants: Wants): number {
  const text = normal(`${job.title} ${job.skills?.join(' ') ?? ''} ${job.description ?? ''}`);
  const title = job.title.toLowerCase();
  const roleWords = [wants.role, ...resume.titles].join(' ').toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !/^(senior|junior|lead|intern)$/.test(w));
  return resume.skills.filter((s) => text.includes(normal(s))).length + 2 * new Set(roleWords.filter((w) => title.includes(w))).size;
}

function lead(top: number, close: number, total: number, wants: Wants): string {
  const where = wants.mode === 'remote' ? 'remote ' : '';
  const city = wants.cities[0] ? ` in ${wants.cities[0]} or remote` : '';
  if (top) return top === 1 ? `One ${where}job fits your resume${city}. I’d rather show you one than pad the list.` : `${top} ${where}jobs fit your resume${city}. Best match first.`;
  if (close) return `I checked ${total} jobs and none is a real match${city} right now. These came closest, so you can see what’s missing.`;
  return `I checked ${total} jobs and found no ${where}match${city} right now. Want me to widen the city or the role?`;
}
export const portalDown = (extra?: string): JobsReply => ({
  text: `The Alumnx jobs portal isn’t answering right now, so I can’t search.${extra ? ` ${extra}` : ''} Please try again in a few minutes.`, jobs: [], found: false,
});

export function card(r: Ranked, resume: Resume | undefined, ref: string): JobCard {
  const { job } = r;
  const level = parseLevel(job);
  const place = parsePlace(job);
  const reasons: string[] = [];
  if (resume && level && !level.intern) {
    const asks = level.max === null ? `${level.min}+ years` : `${level.min} to ${level.max} years`;
    reasons.push(`Asks for ${asks}, you have ${resume.years}`);
  }
  if (place.mode === 'remote') reasons.push('Remote');
  else if (place.cities.length) reasons.push(`${place.mode === 'hybrid' ? 'Hybrid, ' : ''}${place.cities.join(' or ')}`);
  else if (!place.mode) reasons.push('Place not stated');
  if (!r.full) reasons.push(FEW_SKILLS);
  const skill = (m: string) => (job.needs ?? []).filter((n) => n.match === m).map((n) => n.skill);
  return {
    id: randomUUID(), ref, title: job.title, url: job.url!, company: job.company, place: job.location,
    level: level ? (level.max === null ? `${level.min}+ years` : `${level.min} to ${level.max} years`) : undefined,
    matched: [...skill('yes'), ...skill('close')].slice(0, 6), missing: skill('no').slice(0, 4), reasons,
    score: r.full ? r.score : undefined,
  };
}

/** A plain search such as "React jobs in Pune". Works without a resume. */
export async function searchJobs(filters: Filters & { keyword: string }, ctx: JobsContext): Promise<JobsReply> {
  ctx.onStage('searching');
  const result = await searchByKeyword(filters.keyword);
  if (result.status === 'down') return portalDown();
  const city = filters.city ? cityOf(filters.city) ?? filters.city : undefined;
  const wants: Wants = { cities: city ? [city] : [], mode: filters.mode };
  const inIndia = result.jobs.filter((j) => j.url && !parsePlace(j).abroad);
  const fits = inIndia.filter((j) => !['not_remote', 'wrong_city'].includes(whyNot(j, 50, wants) ?? ''));
  const stated = [...fits].sort((a, b) => Number(!parsePlace(a).mode) - Number(!parsePlace(b).mode));
  const shown = (stated.length ? stated : inIndia).slice(0, 5);
  const what = `“${filters.keyword}”`;
  const where = `${filters.mode === 'remote' ? ' remote' : ''}${city ? ` in ${city}` : ''}`;
  const text = stated.length
    ? `I found ${stated.length === 1 ? 'one job' : `${stated.length} jobs`} for ${what}${where}.${stated.length > 5 ? ' Here are five.' : ''}`
    : shown.length ? `Nothing for ${what}${where} right now. These are open elsewhere.` : `Nothing on the Alumnx portal for ${what} right now. Try a broader word, such as “developer” or “data”.`;
  return {
    text, found: shown.length > 0, jobsSavedAt: result.status === 'saved' ? result.savedAt : undefined,
    jobs: shown.map((job, i) => {
      const plain = card({ job, full: false, score: NO_SCORE }, undefined, `J${ctx.nextRef + i}`);
      return { ...plain, matched: (job.skills ?? []).slice(0, 5), reasons: plain.reasons.filter((r) => r !== FEW_SKILLS) };
    }),
    removed: result.jobs.length > inIndia.length ? [{ reason: REASONS.outside_india, count: result.jobs.length - inIndia.length }] : undefined,
  };
}
