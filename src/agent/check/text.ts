// Turns text into comparable tokens, so "₹20,060", "Rs 20060" and "20,060 rupees" can be matched.

export type Token = { value: string; start: number; end: number };

const WORD_NUMBERS: Record<string, string> = {
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FULL_MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const DAYS = new Set([
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'saturdays',
  'sundays',
  'mondays',
  'fridays',
  'weekdays',
  'pm',
  'am',
  'yes',
  'no',
]);

const TOKEN = new RegExp(
  [
    /https?:\/\/[^\s<>)|]+/,
    /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/,
    /(?:[a-z0-9-]+\.)+(?:com|in|org|ai|dev|app|io|net)\b(?:\/[^\s<>)|,]*)?/,
    /(?:₹|\brs\.?|\binr)\s*(?=\d)/,
    /\d+(?:,\d{2,3})+(?:\.\d+)?/,
    /\d+(?:\.\d+)?/,
    /[\p{L}\p{M}]+(?:['’][\p{L}]+)*/u,
    /%/,
  ]
    .map((r) => r.source)
    .join('|'),
  'giu',
);

export function tokenize(text: string): Token[] {
  const same = (from: string, to: string) => to.padEnd(from.length).slice(0, from.length); // keep every position
  const input = text
    .replace(/\b(1[3-9]|2[0-3]):(\d\d):\d\d\b/g, (m, hour, minute) =>
      same(m, `${Number(hour) - 12}:${minute} pm`),
    )
    .replace(/\b(1[3-9]|2[0-3]):00\b/g, (m, hour) => same(m, `${Number(hour) - 12} pm`))
    .replace(/(\d):00\b/g, '$1   ');
  const out: Token[] = [];
  for (const m of input.matchAll(TOKEN)) {
    let value = m[0].toLowerCase().replace(/’/g, "'");
    if (/^(₹|rs|inr)/.test(value)) value = '₹';
    else if (/^\d/.test(value)) value = value.replace(/,/g, '');
    else if (value.includes('/') || /\.\w/.test(value))
      value = value.replace(/^https?:\/\/(www\.)?/, '').replace(/[.,;:/]+$/, '');
    else if (FULL_MONTHS.includes(value)) value = MONTHS[FULL_MONTHS.indexOf(value)];
    else if (value === 'sept') value = 'sep';
    else value = WORD_NUMBERS[value] ?? value;
    const previous = out.at(-1);
    if (/^(lakhs?|lacs?)$/.test(value) && previous && /^\d/.test(previous.value)) {
      previous.value = String(Math.round(Number(previous.value) * 100_000));
      previous.end = m.index + m[0].length;
      continue;
    }
    out.push({ value, start: m.index, end: m.index + m[0].length });
  }
  return out;
}
export const words = (text: string) => tokenize(text).map((t) => t.value);

const UNIT = /^(week|month|day|hour|year|minute|leader|seat|student|lpa|plan|step)s?$/;

/**
 * The parts of a text that must never be wrong: numbers, money, dates, links and emails.
 * Each keeps its unit or month, so "5 leaders" can never support "₹5", nor "6 January" a "6 months".
 */
export function facts(text: string): string[] {
  const list = words(text.replace(/^\s*\d+[.)]\s+/gm, ''));
  return list.flatMap((value, i) => {
    const before = list[i - 1] ?? '';
    const after = list[i + 1] ?? '';
    if (/^\d/.test(value)) {
      if (before === '₹') return [`₹${value}`];
      if (after === '%') return [`${value}%`];
      const month = MONTHS.includes(after) ? after : MONTHS.includes(before) ? before : '';
      if (month && Number(value) <= 31) return [value + month];
      const unit = after.match(UNIT)?.[1];
      return [unit ? value + unit : value];
    }
    return /@|\.\w|\//.test(value) ? [value] : [];
  });
}

/** Capitalised words that do not start a sentence or a line: people, companies, places, tools. */
export function names(text: string): string[] {
  const found = [...text.matchAll(/(?<=[\p{L}\p{N},;)’'] )([A-Z][\p{L}’']+|[A-Z]{2,})/gu)];
  return found
    .map((m) => words(m[1].replace(/['’]s$/, ''))[0])
    .filter((v) => v && !MONTHS.includes(v) && !DAYS.has(v) && !/^\d/.test(v));
}

export const sentences = (text: string) => text.split(/(?<=[.!?।])\s+|\n/).filter((s) => s.trim());

const NEGATIVE = /\b(no|not|never|without|cannot|none|nahin?|\w+n['’]t)\b|नहीं|नही/i;
/** True if the text says something is not so. A leading "No," answers a question, so it does not count. */
export const isNegative = (text: string) =>
  NEGATIVE.test(
    text.replace(/^\s*(no|not quite|not exactly|nahi)[,.!]\s*/i, '').replace(/\bnot only\b/gi, ''),
  );

/** False for Hindi, and for Hindi written in English letters. */
export const isEnglish = (text: string) => {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length >= letters.length / 2;
  return latin && !/\b(hai|hain|nahin?|aap|aapko|kya|mein|ke liye|hoga|karna|sakte)\b/i.test(text);
};
