// From a resume to a short list in five fixed steps: read, search, filter, compare, rank.
// Plain searches such as "React jobs in Pune" are at the end.
import type { Spender } from '../costs/budget';
import type { Profile, Reply, Resume, Stage, WorkMode } from '../contracts';
import { db } from '../platform/db';
import { compareJobs } from './compare';
import { cityOf, normal, parsePlace } from './fields';
import { searchByKeyword, searchByResume, type Found } from './portal';
import { placeProblem, rank, REASONS, whyNot, type Reason } from './rank';
import { readResume } from './resume';
import type { Job, Wants } from './types';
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
  // Reading comes first, and alone: a file that turns out not to be a resume must never reach the portal.
  const resume = await readResume(resumeText, ctx.spender, ctx.signal);
  await db().query(
    `insert into profile (visitor_id, resume) values ($1, $2)
     on conflict (visitor_id) do update set resume = excluded.resume, updated_at = now()`,
    [ctx.visitorId, JSON.stringify(resume)],
  );
  await db().query('delete from job_pool where visitor_id = $1', [ctx.visitorId]);
  ctx.profile.resume = resume;
  const pool = await findJobs(resumeText, keywords(resume, ctx.profile.targetRole), ctx);
  return pool ? shortlist(pool, resume, {}, ctx) : PORTAL_DOWN;
}

/** The saved resume with new filters. "Only remote ones" reuses the last search if it is under a day old. */
export async function matchSavedResume(filters: Filters, ctx: JobsContext): Promise<JobsResult> {
  const { resume } = ctx.profile;
  if (!resume) return NO_RESUME;
  let pool = filters.role ? null : await savedPool(ctx.visitorId);
  if (!pool) {
    const summary = `${resume.titles.join(', ')}\nSkills: ${resume.skills.join(', ')}\nExperience: ${resume.years} years`;
    pool = await findJobs(summary, keywords(resume, filters.role ?? ctx.profile.targetRole), ctx);
  }
  return pool ? shortlist(pool, resume, filters, ctx) : PORTAL_DOWN;
}

const keywords = (resume: Resume, role?: string) =>
  [...new Set([role ?? '', ...resume.searches].map((s) => s.toLowerCase()).filter(Boolean))].slice(0, 5);

/** Every job found for one person. Kept for a day, so a follow-up does not search again. */
async function findJobs(resumeText: string, searches: string[], ctx: JobsContext): Promise<Found | null> {
  ctx.onStage('searching');
  const results = await Promise.all([
    searchByResume(resumeText, ctx.visitorId),
    ...searches.map(searchByKeyword),
  ]);
  const answered = results.filter((r) => r !== null);
  if (!answered.length) return null;
  const pool: Found = {
    jobs: withoutRepeats(answered.flatMap((r) => r.jobs)).slice(0, POOL_AT_MOST),
    fetchedAt: new Date(Math.min(...answered.map((r) => r.fetchedAt.getTime()))), // as old as its oldest part
    isSavedCopy: answered.some((r) => r.isSavedCopy),
  };
  await db().query(
    `insert into job_pool (visitor_id, jobs, fetched_at, is_saved_copy) values ($1, $2, $3, $4)
     on conflict (visitor_id) do update
       set jobs = excluded.jobs, fetched_at = excluded.fetched_at, is_saved_copy = excluded.is_saved_copy`,
    [ctx.visitorId, JSON.stringify(pool.jobs), pool.fetchedAt, pool.isSavedCopy],
  );
  return pool;
}

/** A pool made while the portal was down is not reused, because the portal may be back. */
async function savedPool(visitorId: string): Promise<Found | null> {
  const { rows } = await db().query(
    `select jobs, fetched_at from job_pool
     where visitor_id = $1 and not is_saved_copy and fetched_at > now() - interval '24 hours'`,
    [visitorId],
  );
  return rows[0] ? { jobs: rows[0].jobs, fetchedAt: rows[0].fetched_at, isSavedCopy: false } : null;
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

/** Steps three to five: filter, compare, rank. */
async function shortlist(
  pool: Found,
  resume: Resume,
  filters: Filters,
  ctx: JobsContext,
): Promise<JobsResult> {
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

  if (promising.length) ctx.onStage('comparing');
  const compared = await compareJobs(promising, resume, wants.role, ctx.spender, ctx.signal);
  const { top, close, weak } = rank(compared, resume, wants);
  const shown = top.length ? top : close;
  remove('weak_fit', possible.length - promising.length + weak - close.length);

  return {
    text: shortlistSummary({ top: top.length, close: close.length, checked: pool.jobs.length }, wants),
    jobs: shown.map((ranked, i) => matchedCard(ranked, resume, `J${ctx.nextRef + i}`)),
    close: !top.length && close.length > 0,
    removed: [...removed]
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => ({ reason: REASONS[reason], count })),
    jobsSavedAt: pool.isSavedCopy ? pool.fetchedAt.toISOString() : undefined,
  };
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
  const found = await searchByKeyword(query.keyword);
  if (!found) return PORTAL_DOWN;
  const city = query.city && (cityOf(query.city) ?? query.city);
  const wants: Wants = { cities: city ? [city] : [], mode: query.mode };

  const abroad = found.jobs.filter((job) => parsePlace(job).abroad).length;
  const open = found.jobs.filter((job) => job.url && !parsePlace(job).abroad);
  const fits = open.filter((job) => !placeProblem(job, wants));
  fits.sort((a, b) => Number(!parsePlace(a).mode) - Number(!parsePlace(b).mode)); // "place not stated" goes last
  return {
    text: searchSummary({ ...query, city }, fits.length, open.length),
    jobs: (fits.length ? fits : open).slice(0, 5).map((job, i) => searchCard(job, `J${ctx.nextRef + i}`)),
    removed: abroad ? [{ reason: REASONS.outside_india, count: abroad }] : undefined,
    jobsSavedAt: found.isSavedCopy ? found.fetchedAt.toISOString() : undefined,
  };
}
