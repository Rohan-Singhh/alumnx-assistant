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
  place_unknown: 'that don’t say where',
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
  if (wants.mode && wants.mode !== 'any' && place.mode !== wants.mode)
    return place.mode ? 'wrong_mode' : 'place_unknown';
  if (!wants.cities.length || place.mode === 'remote') return null;
  if (!place.names) return 'place_unknown'; // "India" could be anywhere, so it isn't a yes
  const isThere = wants.cities.some(
    (city) => place.cities.includes(city) || place.names.includes(city.toLowerCase()),
  );
  return isThere ? null : 'wrong_city';
}

const POINTS = { yes: 1, close: 0.5, no: 0 };
const SHOW_FROM = 60;
const PARTS = ['skills', 'level', 'role', 'city'] as const;

export type Ranked = { job: Compared; score: Partial<Score> & { total: number }; full: boolean };

/**
 * 50 points for skills, 25 for level, 15 for role, 10 for city. The weights are a judgement, not measured.
 * A part the post doesn't state is left out, and the points for the rest are scaled to 100, so the total can always
 * be worked out from the numbers shown. With fewer than two listed skills it is not "full", and no number is shown.
 */
function score(job: Compared, resume: Pick<Resume, 'years' | 'city'>, wants: Wants): Ranked {
  const level = parseLevel(job);
  const place = parsePlace(job);
  const needs = job.needs ?? [];
  const full = needs.length >= 2;
  const parts: Partial<Score> = { role: job.roleFit ?? 0.5 };
  if (full) {
    const weight = (n: { must: boolean }) => (n.must ? 1 : 0.4);
    const total = sum(needs.map(weight));
    parts.skills = sum(needs.map((n) => weight(n) * POINTS[n.match])) / total;
  }
  if (level) {
    const over = level.max === null ? 0 : resume.years - level.max;
    parts.level = resume.years < level.min ? 0.6 : over <= 1 ? 1 : over <= 3 ? 0.6 : 0.3;
  }
  if (place.mode) {
    const cities = wants.cities.length ? wants.cities : resume.city ? [resume.city] : [];
    parts.city = place.mode === 'remote' || place.cities.some((c) => cities.includes(c)) ? 1 : 0.5;
  }
  const known = PARTS.filter((k) => parts[k] !== undefined);
  const points: Partial<Score> = {};
  for (const k of known) points[k] = Math.round(SCORE_WEIGHTS[k] * parts[k]!);
  return { job, full, score: { ...points, total: Math.round((100 * earned(points)) / possible(points)) } };
}
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
export const earned = ({ skills = 0, level = 0, role = 0, city = 0 }: Partial<Score>) =>
  skills + level + role + city;
/** The most this post could have scored, given what it states. */
export const possible = (points: Partial<Score>) =>
  sum(PARTS.filter((k) => points[k] !== undefined).map((k) => SCORE_WEIGHTS[k]));

/**
 * Three separate groups: up to five matches; if there are none, up to three near misses; and up to three
 * jobs for a fitting role whose post says too little to score. A vague post never takes the place of the others.
 */
export function rank(
  jobs: Compared[],
  resume: Pick<Resume, 'years' | 'city'>,
  wants: Wants,
): { top: Ranked[]; close: Ranked[]; unscored: Ranked[]; weak: number } {
  const best = (a: Ranked, b: Ranked) =>
    b.score.total - a.score.total ||
    (b.score.skills ?? 0) - (a.score.skills ?? 0) ||
    a.job.title.localeCompare(b.job.title);
  const all = jobs.map((job) => score(job, resume, wants)).sort(best);
  const scored = all.filter((r) => r.full);
  const top = scored.filter((r) => r.score.total >= SHOW_FROM).slice(0, 5);
  const close = top.length ? [] : scored.slice(0, 3);
  const vague = all.filter((r) => !r.full && (r.job.roleFit ?? 0) >= 0.5);
  const good = scored.filter((r) => r.score.total >= SHOW_FROM).length;
  return { top, close, unscored: vague.slice(0, 3), weak: all.length - good - close.length - vague.length };
}
