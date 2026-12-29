// From a resume to a short list in five fixed steps: read, search, filter, compare, rank.
// Plain searches such as "React jobs in Pune" are at the end.
import type { Spender } from '../costs/budget';
import type { Profile, Reply, Resume, Stage, WorkMode } from '../contracts';
import { db } from '../platform/db';
import { compareJobs } from './compare';
import { cityOf, parsePlace } from './fields';
import { searchByKeyword, searchByResume, type Found } from './portal';
import { rank, REASONS, whyNot, type Reason } from './rank';
import { normal, readResume } from './read';
import type { Compared, Job, Wants } from './types';
import { matchedCard, NO_RESUME, PORTAL_DOWN, searchCard, searchSummary, shortlistSummary } from './wording';

export type JobsContext = {
  visitorId: string;
  profile: Profile;
  nextRef: number;
  spender: Spender;
  signal: AbortSignal;
  onStage: (stage: Stage) => void;
};
type Filters = { city?: string; mode?: WorkMode; role?: string };
/** The jobs part of a reply. Its text is written in code, from counts we know are right. */
export type JobsResult = Pick<Reply, 'jobs' | 'close' | 'removed' | 'jobsSavedAt' | 'askForResume'> & {
  text: string;
};

const COMPARE_AT_MOST = 12;
const POOL_AT_MOST = 120;

/** A new resume: read it, remember the profile, then search and rank. */
export async function matchNewResume(resumeText: string, ctx: JobsContext): Promise<JobsResult> {
  ctx.onStage('reading');
  // The portal's resume search needs only the text, so it runs while the model is still reading.
  const [resume, byResume] = await Promise.all([
    readResume(resumeText, ctx.spender, ctx.signal),
    searchByResume(resumeText, ctx.visitorId),
  ]);
  await db().query(
    `insert into profile (visitor_id, resume) values ($1, $2)
     on conflict (visitor_id) do update set resume = excluded.resume, updated_at = now()`,
    [ctx.visitorId, JSON.stringify(resume)],
  );
  ctx.profile.resume = resume;
  ctx.onStage('searching');
  const byKeyword = await Promise.all(keywords(resume, ctx.profile.targetRole).map(searchByKeyword));
  return shortlist(await newPool([byResume, ...byKeyword], ctx.visitorId), resume, {}, ctx);
}

/** The saved resume with new filters. "Only remote ones" reuses the last search if it is under a day old. */
export async function matchSavedResume(filters: Filters, ctx: JobsContext): Promise<JobsResult> {
  const { resume } = ctx.profile;
  if (!resume) return NO_RESUME;
  const isNewRole = !!filters.role && !resume.searches.some((s) => normal(s) === normal(filters.role!));
  const saved = isNewRole ? null : await savedPool(ctx.visitorId);
  if (saved) return shortlist(saved, resume, filters, ctx);

  ctx.onStage('searching');
  const summary = `${resume.titles.join(', ')}\nSkills: ${resume.skills.join(', ')}\nExperience: ${resume.years} years`;
  const results = await Promise.all([
    searchByResume(summary, ctx.visitorId),
    ...keywords(resume, filters.role ?? ctx.profile.targetRole).map(searchByKeyword),
  ]);
  return shortlist(await newPool(results, ctx.visitorId), resume, filters, ctx);
}

const keywords = (resume: Resume, role?: string) =>
  [...new Set([role ?? '', ...resume.searches].map((s) => s.toLowerCase()).filter(Boolean))].slice(0, 5);

// The pool: every job found for this person, kept so a follow-up does not search again.
type Pool = { jobs: Compared[]; savedAt?: string; down: boolean };

async function newPool(results: Found[], visitorId: string): Promise<Pool> {
  const answered = results.filter((r) => r.status !== 'down');
  const jobs = withoutRepeats(answered.flatMap((r) => r.jobs)).slice(0, POOL_AT_MOST);
  const savedAt = answered.flatMap((r) => (r.status === 'saved' ? [r.savedAt] : [])).sort()[0];
  if (jobs.length) {
    await db().query(
      `insert into job_pool (visitor_id, jobs, from_cache) values ($1, $2, $3)
       on conflict (visitor_id) do update set jobs = excluded.jobs, from_cache = excluded.from_cache, fetched_at = now()`,
      [visitorId, JSON.stringify(jobs), !!savedAt],
    );
  }
  return { jobs, savedAt, down: !answered.length };
}

async function savedPool(visitorId: string): Promise<Pool | null> {
  const { rows } = await db().query(
    `select jobs, from_cache, fetched_at from job_pool where visitor_id = $1 and fetched_at > now() - interval '24 hours'`,
    [visitorId],
  );
  const [pool] = rows;
  return pool
    ? { jobs: pool.jobs, savedAt: pool.from_cache ? pool.fetched_at.toISOString() : undefined, down: false }
    : null;
}

/** The same post can come from several searches, or be listed twice. The one that says the most is kept. */
function withoutRepeats(jobs: Job[]): Job[] {
  const fullestFirst = [...jobs].sort((a, b) => (b.description?.length ?? 0) - (a.description?.length ?? 0));
  const seen = new Set<string>();
  return fullestFirst.filter((job) => {
    const keys = [job.url, normal(`${job.title}${job.company ?? ''}${job.location ?? ''}`)].filter(
      (k) => k !== null,
    );
    const isRepeat = keys.some((key) => seen.has(key));
    keys.forEach((key) => seen.add(key));
    return !isRepeat;
  });
}

async function shortlist(
  pool: Pool,
  resume: Resume,
  filters: Filters,
  ctx: JobsContext,
): Promise<JobsResult> {
  if (pool.down) return PORTAL_DOWN;
  const wants = wantsFrom(filters, ctx.profile);
  const removed = new Map<Reason, number>();
  const remove = (reason: Reason, count = 1) => removed.set(reason, (removed.get(reason) ?? 0) + count);

  ctx.onStage('filtering');
  const possible = pool.jobs.filter((job) => {
    const reason = whyNot(job, resume.years, wants);
    if (reason) remove(reason);
    return !reason;
  });
  const promising = possible
    .sort((a, b) => overlap(b, resume, wants) - overlap(a, resume, wants))
    .slice(0, COMPARE_AT_MOST);
  remove('weak_fit', possible.length - promising.length);

  if (promising.some((job) => !job.needs)) ctx.onStage('comparing');
  const compared = await compareNew(promising, pool, resume, wants, ctx);
  const { top, close, weak } = rank(compared, resume, wants);
  const shown = top.length ? top : close;
  remove('weak_fit', weak - close.length);

  return {
    text: shortlistSummary({ top: top.length, close: close.length, checked: pool.jobs.length }, wants),
    jobs: shown.map((ranked, i) => matchedCard(ranked, resume, `J${ctx.nextRef + i}`)),
    close: !top.length && close.length > 0,
    removed: [...removed]
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => ({ reason: REASONS[reason], count })),
    jobsSavedAt: pool.savedAt,
  };
}

/** Compares only the jobs we have not compared before, and keeps the result in the pool. */
async function compareNew(
  jobs: Compared[],
  pool: Pool,
  resume: Resume,
  wants: Wants,
  ctx: JobsContext,
): Promise<Compared[]> {
  const results = await compareJobs(
    jobs.filter((job) => !job.needs),
    resume,
    wants.role,
    ctx.spender,
    ctx.signal,
  );
  if (!results.length) return jobs;
  const byLink = new Map(results.map((job) => [job.url, job]));
  const update = (list: Compared[]) => list.map((job) => byLink.get(job.url) ?? job);
  await db().query('update job_pool set jobs = $2 where visitor_id = $1', [
    ctx.visitorId,
    JSON.stringify(update(pool.jobs)),
  ]);
  return update(jobs);
}

/** What was asked for now comes first, then what the person told us before. */
function wantsFrom(filters: Filters, profile: Profile): Wants {
  const mode = filters.mode ?? profile.workMode;
  const city = filters.city ?? (filters.mode === 'remote' ? undefined : profile.city);
  const anywhere = !city || /^any/i.test(city);
  return { cities: anywhere ? [] : [cityOf(city) ?? city], mode, role: filters.role ?? profile.targetRole };
}

/** A cheap first guess at fit, used only to choose which twelve jobs are worth comparing properly. */
function overlap(job: Job, resume: Resume, wants: Wants): number {
  const post = normal(`${job.title} ${job.skills?.join(' ') ?? ''} ${job.description ?? ''}`);
  const title = job.title.toLowerCase();
  const roleWords = [wants.role, ...resume.titles]
    .join(' ')
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 2 && !SENIORITY.test(w));
  const skills = resume.skills.filter((skill) => post.includes(normal(skill))).length;
  return skills + 2 * new Set(roleWords.filter((word) => title.includes(word))).size;
}
const SENIORITY = /^(senior|junior|lead|intern)$/;

/** "React jobs in Pune". Needs no resume and no model. */
export async function searchJobs(
  query: { keyword: string; city?: string; mode?: WorkMode },
  ctx: JobsContext,
): Promise<JobsResult> {
  ctx.onStage('searching');
  const result = await searchByKeyword(query.keyword);
  if (result.status === 'down') return PORTAL_DOWN;
  const city = query.city && (cityOf(query.city) ?? query.city);

  const open = result.jobs.filter((job) => job.url && !parsePlace(job).abroad);
  const fits = open.filter((job) => {
    const place = parsePlace(job);
    if (query.mode === 'remote' && place.mode !== 'remote') return false;
    return !city || place.mode === 'remote' || !place.cities.length || place.cities.includes(city);
  });
  fits.sort((a, b) => Number(!parsePlace(a).mode) - Number(!parsePlace(b).mode)); // "place not stated" goes last
  const abroad = result.jobs.filter((job) => parsePlace(job).abroad).length;
  return {
    text: searchSummary({ ...query, city }, fits.length, open.length),
    jobs: (fits.length ? fits : open).slice(0, 5).map((job, i) => searchCard(job, `J${ctx.nextRef + i}`)),
    removed: abroad ? [{ reason: REASONS.outside_india, count: abroad }] : undefined,
    jobsSavedAt: result.status === 'saved' ? result.savedAt : undefined,
  };
}
