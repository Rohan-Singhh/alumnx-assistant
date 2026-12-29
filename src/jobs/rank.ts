// Filter and rank. No model here: the same jobs and the same resume always give the same order.
import { SCORE_WEIGHTS, type Resume, type Score } from '../contracts';
import { parseLevel, parsePlace } from './fields';
import type { Compared, Job, Wants } from './types';

/** Read after a count: "12 needing more experience". */
export const REASONS = {
  no_link: 'without a link',
  outside_india: 'outside India',
  wrong_mode: 'with a different way of working',
  wrong_city: 'in another city',
  too_senior: 'needing more experience',
  too_junior: 'for interns',
  weak_fit: 'that match weakly',
} as const;
export type Reason = keyof typeof REASONS;

/** Why a job should never be shown to this person, or null if it may be. */
export function whyNot(job: Job, years: number, wants: Wants): Reason | null {
  if (!job.url) return 'no_link';
  const level = parseLevel(job);
  if (level && level.min - years > (level.min >= 5 ? 1.5 : 1)) return 'too_senior';
  if (level?.intern && years >= 2) return 'too_junior';
  return placeProblem(job, wants);
}

export function placeProblem(job: Job, wants: Wants): Reason | null {
  const place = parsePlace(job);
  if (place.abroad) return 'outside_india';
  if (wants.mode && wants.mode !== 'any' && place.mode !== wants.mode) return 'wrong_mode';
  if (!wants.cities.length || place.mode === 'remote' || !place.names) return null;
  const isThere = wants.cities.some(
    (city) => place.cities.includes(city) || place.names.includes(city.toLowerCase()),
  );
  return isThere ? null : 'wrong_city';
}

const POINTS = { yes: 1, close: 0.5, no: 0 };
const SHOW_FROM = 60;

export type Ranked = { job: Compared; score: Score & { total: number }; full: boolean };

/**
 * 50 points for skills, 25 for level, 15 for role, 10 for city. Only what the portal states is scored,
 * then scaled to 100. With fewer than two listed skills the result is not "full" and no number is shown.
 */
function score(job: Compared, resume: Pick<Resume, 'years' | 'city'>, wants: Wants): Ranked {
  const level = parseLevel(job);
  const place = parsePlace(job);
  const needs = job.needs ?? [];
  const full = needs.length >= 2;
  const parts: Partial<Score> = { role: job.roleFit ?? 0.5 };
  if (full) {
    const weight = (n: { must: boolean }) => (n.must ? 1 : 0.4);
    const total = needs.reduce((sum, n) => sum + weight(n), 0);
    parts.skills = needs.reduce((sum, n) => sum + weight(n) * POINTS[n.match], 0) / total;
  }
  if (level) {
    const over = level.max === null ? 0 : resume.years - level.max;
    parts.level = resume.years < level.min ? 0.6 : over <= 1 ? 1 : over <= 3 ? 0.6 : 0.3;
  }
  if (place.mode) {
    const cities = wants.cities.length ? wants.cities : resume.city ? [resume.city] : [];
    parts.city = place.mode === 'remote' || place.cities.some((c) => cities.includes(c)) ? 1 : 0.5;
  }
  const known = Object.keys(parts) as (keyof Score)[];
  const possible = known.reduce((sum, k) => sum + SCORE_WEIGHTS[k], 0);
  const points = known.reduce((sum, k) => sum + SCORE_WEIGHTS[k] * parts[k]!, 0);
  const show = (k: keyof Score) => Math.round(SCORE_WEIGHTS[k] * (parts[k] ?? 0));
  return {
    job,
    full,
    score: {
      skills: show('skills'),
      level: show('level'),
      role: show('role'),
      city: show('city'),
      total: Math.round((100 * points) / possible),
    },
  };
}

/** The best five or fewer. If nothing qualifies, up to three near misses, marked as such. */
export function rank(
  jobs: Compared[],
  resume: Pick<Resume, 'years' | 'city'>,
  wants: Wants,
): { top: Ranked[]; close: Ranked[]; weak: number } {
  const best = (a: Ranked, b: Ranked) =>
    b.score.total - a.score.total ||
    b.score.skills - a.score.skills ||
    a.job.title.localeCompare(b.job.title);
  const all = jobs.map((job) => score(job, resume, wants)).sort(best);
  const full = all.filter((r) => r.full && r.score.total >= SHOW_FROM);
  const limited = all.filter((r) => !r.full && (r.job.roleFit ?? 0) >= 0.5);
  const top = [...full, ...limited].slice(0, 5);
  return { top, close: top.length ? [] : all.slice(0, 3), weak: all.length - full.length - limited.length };
}
