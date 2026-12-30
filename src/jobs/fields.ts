// Reads level and place out of whatever text a job post has.
import type { Job } from './types';

/** For comparing names of skills and roles: "Node.js", "NodeJS" and "node js" become the same. */
export const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s.]*js\b/g, 'js')
    .replace(/[^a-z0-9+#]+/g, '');

export type Level = { min: number; max: number | null; intern?: boolean };

const RANGE = /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?|yoe)/;
const AT_LEAST = /(\d{1,2})\s*\+?\s*(?:years?|yrs?|yoe)/;
const JUNIOR = /\bfreshers?\b|\bentry[- ]level\b|\bnew grad\b|\bjunior\b/;
const SENIOR = /\b(senior|sr\.?|lead|staff|principal|architect|head|director|vp|manager)\b/;
/** A line that asks something of the applicant, unlike "Acme has 20 years of experience". */
const ASKS =
  /^\W*\d|\b(you|your|require[sd]?|requirements?|minimum|min\.?|at least|must|need|needs|should|looking for|preferred|candidates?)\b/;

/** The experience a job asks for, or null if it does not say. */
export function parseLevel(job: Job): Level | null {
  const title = job.title.toLowerCase();
  if (/\bintern(ship)?\b|\btrainee\b/.test(title)) return { min: 0, max: 1, intern: true };

  const stated = (job.experience ?? '').toLowerCase();
  const bareRange = stated.match(/^\s*(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*$/); // "2-4", with no unit
  if (bareRange) return { min: Number(bareRange[1]), max: Number(bareRange[2]) };

  const requirements = (job.description ?? '')
    .toLowerCase()
    .split(/[.;\n]/)
    .filter(
      (line) => /experience|\bexp\b|\byoe\b|fresher|entry[- ]level|new grad/.test(line) && ASKS.test(line),
    );
  for (const text of [stated, title, ...requirements]) {
    const range = text.match(RANGE);
    if (range) return { min: Number(range[1]), max: Number(range[2]) };
    const from = text.match(AT_LEAST);
    if (from) return { min: Number(from[1]), max: null };
    if (JUNIOR.test(text)) return { min: 0, max: 2 };
  }
  return SENIOR.test(title) ? { min: 5, max: null } : null;
}

const CITIES: Record<string, string[]> = {
  Bengaluru: ['bengaluru', 'bangalore'],
  Hyderabad: ['hyderabad', 'secunderabad'],
  'Delhi NCR': ['delhi', 'gurgaon', 'gurugram', 'noida', 'faridabad', 'ghaziabad', 'ncr'],
  Mumbai: ['mumbai', 'thane'],
  Thiruvananthapuram: ['thiruvananthapuram', 'trivandrum'],
  Visakhapatnam: ['visakhapatnam', 'vizag'],
  ...Object.fromEntries(
    [
      'Pune',
      'Chennai',
      'Kolkata',
      'Ahmedabad',
      'Kochi',
      'Jaipur',
      'Indore',
      'Coimbatore',
      'Chandigarh',
      'Bhopal',
      'Nagpur',
      'Lucknow',
      'Surat',
      'Vadodara',
      'Mysuru',
      'Mangaluru',
      'Vijayawada',
      'Bhubaneswar',
      'Patna',
      'Goa',
      'Mohali',
    ].map((city) => [city, [city.toLowerCase()]]),
  ),
};
export const cityOf = (text: string | undefined): string | undefined => citiesIn(text ?? '')[0];
const citiesIn = (text: string) =>
  Object.keys(CITIES).filter((city) =>
    CITIES[city].some((name) => new RegExp(`\\b${name}\\b`, 'i').test(text)),
  );

/** Every country except India, from the names built into the runtime, plus cities often given without one. */
const ABROAD = (() => {
  const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  const countries = letters.flatMap((a) =>
    letters.map((b) => (a + b === 'IN' ? undefined : names.of(a + b))),
  );
  const others = [
    'usa',
    'us',
    'uk',
    'uae',
    'europe',
    'emea',
    'apac',
    'london',
    'berlin',
    'munich',
    'paris',
    'amsterdam',
    'dublin',
    'zurich',
    'tokyo',
    'sydney',
    'toronto',
    'vancouver',
    'dubai',
    'new york',
    'san francisco',
    'seattle',
    'austin',
    'boston',
    'chicago',
    'redmond',
    'california',
    'texas',
  ];
  const all = [...countries.filter((c) => !!c), ...others].map((c) =>
    c!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  return new RegExp(`\\b(${all.join('|')})\\b`, 'i');
})();

type Place = {
  mode: 'remote' | 'hybrid' | 'office' | null;
  cities: string[];
  /** The place as written, in lower case, without "India" and words about remote work. Empty if no place is named. */
  names: string;
  abroad: boolean;
};

export function parsePlace(job: Job): Place {
  const location = job.location ?? '';
  const about = `${job.title}. ${job.description ?? ''}`;
  const cities = citiesIn(location);
  const names = location
    .toLowerCase()
    .replace(/\b(india|remote|hybrid|on-?site|office|in|work from home|wfh|anywhere)\b/g, '')
    .replace(/[^a-z]+/g, ' ')
    .trim();
  const isIndia = cities.length > 0 || /\bindia\b/i.test(location);
  const onlyForUs = /\b(us|u\.s\.|united states)[- ]?(based )?only\b/i.test(about);
  return {
    mode: modeOf(location, about),
    cities,
    names,
    abroad: onlyForUs || (!isIndia && ABROAD.test(location)),
  };
}

/** "Not a remote role" and "no remote" say the opposite of "remote", so they are taken out before looking for it. */
const DENIED =
  /\b(?:no|not|non|never|without|isn['’]t|don['’]t|doesn['’]t)\b[\s-]*(?:(?:an?|the|fully|100%|open|to|for|offer|allow|support|have|any)\s+)*(?:remote|hybrid|work from home|wfh)\b(?:\s+(?:role|position|job|work|working|opportunity)\b)?|\b(?:remote|hybrid|work from home|wfh)(?: work(?:ing)?| option)?\s+(?:is|are)\s+not\b/gi;

/** The location field decides. The description counts only when it is plainly about this job, not "hybrid search". */
function modeOf(place: string, post: string): Place['mode'] {
  const [location, about] = [place, post].map((text) => text.replace(DENIED, ' '));
  if (/\bhybrid\b/i.test(location)) return 'hybrid';
  if (/\bremote\b|work from home|\bwfh\b|\banywhere\b/i.test(location)) return 'remote';
  if (/\bhybrid (role|work|working|model|mode|position|job|setup)\b/i.test(about)) return 'hybrid';
  if (
    /\b(fully|100%|completely) remote\b|\bremote (role|position|job|work|first|opportunity)\b|\bwork from home\b/i.test(
      about,
    )
  )
    return 'remote';
  return place ? 'office' : null;
}
