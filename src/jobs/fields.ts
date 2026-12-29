// Reads level and place out of whatever text a job post has.
import type { Job } from './types';

export type Level = { min: number; max: number | null; intern?: boolean };

export function parseLevel(job: Job): Level | null {
  const title = job.title.toLowerCase();
  if (/\bintern(ship)?\b|\btrainee\b/.test(title)) return { min: 0, max: 1, intern: true };
  const lines = (job.description ?? '')
    .toLowerCase()
    .split(/[.;\n]/)
    .filter((l) => /experience|\bexp\b|fresher|entry[- ]level|new grad|\byoe\b/.test(l));
  const text = `${job.experience ?? ''} ${title} ${lines.join(' . ')}`.toLowerCase();
  const range =
    text.match(/(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?|yoe)/) ??
    (job.experience ?? '').match(/^\s*(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*$/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const from = text.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?|yoe)/);
  if (from) return { min: Number(from[1]), max: null };
  if (/\bfreshers?\b|entry[- ]level|new grad|\bjunior\b/.test(text)) return { min: 0, max: 2 };
  if (/\b(senior|sr\.?|lead|staff|principal|architect|head|director|vp|manager)\b/.test(title))
    return { min: 5, max: null };
  return null;
}

const CITIES: Record<string, string> = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  pune: 'Pune',
  hyderabad: 'Hyderabad',
  secunderabad: 'Hyderabad',
  chennai: 'Chennai',
  mumbai: 'Mumbai',
  'navi mumbai': 'Mumbai',
  gurgaon: 'Delhi NCR',
  gurugram: 'Delhi NCR',
  noida: 'Delhi NCR',
  delhi: 'Delhi NCR',
  kolkata: 'Kolkata',
  ahmedabad: 'Ahmedabad',
  kochi: 'Kochi',
  jaipur: 'Jaipur',
  indore: 'Indore',
  coimbatore: 'Coimbatore',
  chandigarh: 'Chandigarh',
  bhopal: 'Bhopal',
  trivandrum: 'Thiruvananthapuram',
  thiruvananthapuram: 'Thiruvananthapuram',
  nagpur: 'Nagpur',
  vizag: 'Visakhapatnam',
  visakhapatnam: 'Visakhapatnam',
};
const ABROAD =
  /\b(us|usa|u\.s\.|united states|uk|united kingdom|london|germany|berlin|singapore|dubai|uae|canada|toronto|australia|san francisco|new york|seattle|redmond|europe|ireland|netherlands)\b/;

export const cityOf = (text: string | undefined): string | undefined => citiesIn(text)[0];
function citiesIn(text: string | undefined): string[] {
  const t = (text ?? '').toLowerCase();
  return [
    ...new Set(
      Object.keys(CITIES)
        .filter((c) => new RegExp(`\\b${c}\\b`).test(t))
        .map((c) => CITIES[c]),
    ),
  ];
}

type Place = { mode: 'remote' | 'hybrid' | 'office' | null; cities: string[]; abroad: boolean };
export function parsePlace(job: Job): Place {
  const location = (job.location ?? '').toLowerCase();
  const cities = citiesIn(location);
  const india = cities.length > 0 || /\bindia\b/.test(location);
  const usOnly = /\b(us|u\.s\.|united states)[- ]?(based )?only\b/.test(
    (job.description ?? '').toLowerCase(),
  );
  const abroad = usOnly || (!india && ABROAD.test(location));
  if (!location) return { mode: null, cities, abroad };
  const all = `${location} ${job.title.toLowerCase()} ${(job.description ?? '').toLowerCase().slice(0, 600)}`;
  const mode = /hybrid/.test(all)
    ? 'hybrid'
    : /\bremote\b|work from home|\bwfh\b/.test(all)
      ? 'remote'
      : 'office';
  return { mode, cities, abroad };
}
