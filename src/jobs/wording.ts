// Every sentence about search results, and the cards themselves. Written here so no model can get a count wrong.
import { randomUUID } from 'node:crypto';
import type { JobCard, Resume, WorkMode } from '../contracts';
import { SCORE_WEIGHTS } from '../contracts';
import { parseLevel, parsePlace, type Level } from './fields';
import type { JobsResult } from './match';
import { earned, possible, type Ranked } from './rank';
import type { Job, Wants } from './types';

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
  count: { top: number; close: number; unscored: number; checked: number },
  wants: Wants,
): string {
  const mode = modeText(wants.mode);
  const where = whereText(wants.cities[0], wants.mode);
  const vague = count.unscored
    ? ` ${count.unscored === 1 ? 'One more post says' : `${count.unscored} more posts say`} too little to score.`
    : '';
  if (count.top === 1)
    return `One ${mode}job fits your resume${where}. I’d rather show you one than pad the list.${vague}`;
  if (count.top) return `${count.top} ${mode}jobs fit your resume${where}. Best match first.${vague}`;
  const none = `I checked ${count.checked} jobs and found no real ${mode}match${where} right now.`;
  if (count.close) return `${none} These came closest, so you can see what’s missing.${vague}`;
  if (count.unscored)
    return `${none} ${count.unscored === 1 ? 'This one has a fitting title, but its post says' : 'These have fitting titles, but their posts say'} too little to score.`;
  const wider =
    wants.mode && wants.mode !== 'any'
      ? 'include other ways of working'
      : wants.cities.length
        ? 'look in any city'
        : '';
  return `${none} Want me to ${wider ? `${wider}, or try` : 'try'} a different role?`;
}

export function searchSummary(
  q: { keyword: string; city?: string; mode?: WorkMode },
  fits: number,
  elsewhere: number,
): string {
  const what = `“${q.keyword}”`;
  const where = whereText(q.city, q.mode);
  const mode = modeText(q.mode);
  if (fits === 1) return `I found one ${mode}job for ${what}${where}.`;
  if (fits) return `I found ${fits} ${mode}jobs for ${what}${where}.${fits > 5 ? ' Here are five.' : ''}`;
  if (elsewhere)
    return `No ${mode}jobs for ${what}${where} right now. The portal has ${elsewhere} that ${elsewhere === 1 ? 'doesn’t' : 'don’t'} match that. Want me to widen the search?`;
  return `Nothing on the Alumnx portal for ${what} right now. Try a broader word, such as “developer” or “data”.`;
}
const modeText = (mode?: WorkMode) => (mode && mode !== 'any' ? `${mode} ` : '');
/** A remote job can be done from any city, so it counts, and the sentence says so. */
const whereText = (city?: string, mode?: WorkMode) =>
  !city || mode === 'remote' ? '' : ` in ${city}${mode && mode !== 'any' ? '' : ' or remote'}`;

/** A job matched against a resume. Without two listed skills there is no score, only the reasons. */
export function matchedCard({ job, full, score }: Ranked, resume: Resume, ref: string): JobCard {
  const level = parseLevel(job);
  const reasons = placeReasons(job);
  if (level && !level.intern) reasons.unshift(`Asks for ${yearsText(level)}, you have ${resume.years}`);
  const unstated = PARTS.filter((part) => score[part] === undefined);
  if (!full) reasons.push('The post names too few skills to score');
  else if (unstated.length)
    reasons.push(
      `The post doesn’t state the ${unstated.join(' or ')}, so ${earned(score)} of ${possible(score)} points is scaled to ${score.total}`,
    );
  const needs = job.needs ?? [];
  return {
    ...baseCard(job, ref),
    matched: needs
      .filter((n) => n.match !== 'no')
      .map((n) => (n.match === 'close' ? `${n.skill} (similar)` : n.skill))
      .slice(0, 6),
    missing: needs
      .filter((n) => n.match === 'no')
      .map((n) => n.skill)
      .slice(0, 4),
    reasons,
    ...(full ? { score } : { unscored: true }),
  };
}
const PARTS = Object.keys(SCORE_WEIGHTS) as (keyof typeof SCORE_WEIGHTS)[];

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
