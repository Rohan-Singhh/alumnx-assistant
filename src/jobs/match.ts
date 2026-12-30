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

/** A new resume: read it, remember the profile, then search and rank. */
export async function matchNewResume(resumeText: string, ctx: JobsContext): Promise<JobsResult> {
  ctx.onStage('reading');
  ctx.profile.resume = await readResume(resumeText, ctx.spender, ctx.signal);
  await db().query('update visitor set resume = $2 where id = $1', [
    ctx.visitorId,
    JSON.stringify(ctx.profile.resume),
  ]);
  return matchSavedResume({}, ctx);
}

/** The saved resume, with filters such as "only remote ones". */
export async function matchSavedResume(filters: Filters, ctx: JobsContext): Promise<JobsResult> {
  const { resume } = ctx.profile;
  if (!resume) return NO_RESUME;
  ctx.onStage('searching');
  const found = await findJobs(resume, filters.role ?? ctx.profile.targetRole);
  return found ? shortlist(found, resume, filters, ctx) : PORTAL_DOWN;
}

/**
 * One search by resume and up to five by keyword. The portal gets titles, skills and years, never the resume itself.
 * It remembers each answer for an hour, so a follow-up with a new filter does not search again.
 */
async function findJobs(resume: Resume, role?: string): Promise<Found | null> {
  const summary = `${resume.titles.join(', ')}\nSkills: ${resume.skills.join(', ')}\nExperience: ${resume.years} years`;
  const keywords = new Set(
    [role ?? '', ...resume.searches].map((k) => k.trim().toLowerCase()).filter(Boolean),
  );
  const results = await Promise.all([
    searchByResume(summary),
    ...[...keywords].slice(0, 5).map(searchByKeyword),
  ]);
  const answered = results.filter((r) => r !== null);
  if (!answered.length) return null;
  return {
    jobs: withoutRepeats(answered.flatMap((r) => r.jobs)),
    fetchedAt: new Date(Math.min(...answered.map((r) => r.fetchedAt.getTime()))), // as old as its oldest part
    isSavedCopy: answered.some((r) => r.isSavedCopy),
  };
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
  found: Found,
  resume: Resume,
  filters: Filters,
  ctx: JobsContext,
): Promise<JobsResult> {
  const wants = wantsFrom(filters, ctx.profile);
  const removed = new Map<Reason, number>();
  const remove = (reason: Reason, count = 1) => removed.set(reason, (removed.get(reason) ?? 0) + count);

  ctx.onStage('filtering');
  const possible = found.jobs.filter((job) => {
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
    text: shortlistSummary({ top: top.length, close: close.length, checked: found.jobs.length }, wants),
    jobs: shown.map((ranked, i) => matchedCard(ranked, resume, `J${ctx.nextRef + i}`)),
    close: !top.length && close.length > 0,
    removed: [...removed]
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => ({ reason: REASONS[reason], count })),
    jobsSavedAt: found.isSavedCopy ? found.fetchedAt.toISOString() : undefined,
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
