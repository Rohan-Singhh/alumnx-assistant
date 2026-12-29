// Every sentence about search results, and the cards themselves. Written here so no model can get a count wrong.
import { randomUUID } from 'node:crypto';
import type { JobCard, Resume } from '../contracts';
import { parseLevel, parsePlace, type Level } from './fields';
import type { JobsResult } from './match';
import type { Ranked } from './rank';
import type { Job, Need, Wants } from './types';

export const NO_RESUME: JobsResult = {
  text: 'Send me your resume as a PDF or Word file and I’ll look for jobs that fit. Not ready to share yours? Try it with a made-up one.',
  jobs: [],
  askForResume: true,
};
export const PORTAL_DOWN: JobsResult = {
  text: 'The Alumnx jobs portal isn’t answering right now, so I can’t search. Please try again in a few minutes.',
  jobs: [],
};

export function shortlistSummary(
  count: { top: number; close: number; checked: number },
  wants: Wants,
): string {
  const remote = wants.mode === 'remote' ? 'remote ' : '';
  const where = wants.cities.length ? ` in ${wants.cities[0]} or remote` : '';
  if (count.top === 1)
    return `One ${remote}job fits your resume${where}. I’d rather show you one than pad the list.`;
  if (count.top) return `${count.top} ${remote}jobs fit your resume${where}. Best match first.`;
  if (count.close)
    return `I checked ${count.checked} jobs and none is a real match${where} right now. These came closest, so you can see what’s missing.`;
  return `I checked ${count.checked} jobs and found no ${remote}match${where} right now. Want me to widen the city or the role?`;
}

export function searchSummary(
  q: { keyword: string; city?: string; mode?: string },
  fits: number,
  open: number,
): string {
  const what = `“${q.keyword}”`;
  const where = `${q.mode === 'remote' ? ' remote' : ''}${q.city ? ` in ${q.city}` : ''}`;
  if (fits === 1) return `I found one job for ${what}${where}.`;
  if (fits) return `I found ${fits} jobs for ${what}${where}.${fits > 5 ? ' Here are five.' : ''}`;
  if (open) return `Nothing for ${what}${where} right now. These are open elsewhere.`;
  return `Nothing on the Alumnx portal for ${what} right now. Try a broader word, such as “developer” or “data”.`;
}

/** A job matched against a resume. Without two listed skills there is no score, only the reasons. */
export function matchedCard({ job, full, score }: Ranked, resume: Resume, ref: string): JobCard {
  const level = parseLevel(job);
  const reasons = placeReasons(job);
  if (level && !level.intern) reasons.unshift(`Asks for ${yearsText(level)}, you have ${resume.years}`);
  if (!full) reasons.push('The post lists few skills, so I’m going by the role');
  const skills = (...match: Need['match'][]) =>
    (job.needs ?? []).filter((n) => match.includes(n.match)).map((n) => n.skill);
  return {
    ...baseCard(job, ref),
    matched: skills('yes', 'close').slice(0, 6),
    missing: skills('no').slice(0, 4),
    reasons,
    score: full ? score : undefined,
  };
}

/** A job from a plain search, with the skills the post lists. */
export const searchCard = (job: Job, ref: string): JobCard => ({
  ...baseCard(job, ref),
  matched: (job.skills ?? []).slice(0, 5),
  missing: [],
  reasons: placeReasons(job),
});

function baseCard(job: Job, ref: string) {
  const level = parseLevel(job);
  return {
    id: randomUUID(),
    ref,
    title: job.title,
    url: job.url!, // jobs without a link are filtered out before this
    company: job.company,
    place: job.location,
    level: level ? yearsText(level) : undefined,
  };
}
const yearsText = (level: Level) =>
  level.max === null ? `${level.min}+ years` : `${level.min} to ${level.max} years`;

function placeReasons(job: Job): string[] {
  const { mode, cities } = parsePlace(job);
  if (!mode) return ['Place not stated'];
  if (mode === 'remote') return ['Remote'];
  if (!cities.length) return [];
  return [`${mode === 'hybrid' ? 'Hybrid, ' : ''}${cities.join(' or ')}`];
}
