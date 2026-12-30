// A quote can be real and still be about something else. These rules check that a fact belongs to what the sentence
// says it belongs to: the right plan, the right program, the right benefit and the right end of a date range.
import type { Cite } from '../../contracts';
import { documents, planFees } from '../../knowledge/document';
import { facts, isNegative, sentences } from './text';

type Mention = { plan: string; at: number };
const PLAN_NAMES = /placement (?:support|plan)|\bstandard\b|mentorship/gi;
/** "Unlike Standard" or "more than Standard" compares. It does not say what Standard has. */
const COMPARES =
  /\b(?:unlike|than|except|without|over|on top of|instead of|compared (?:to|with)|from) (?:the )?$/i;

function plansNamed(sentence: string): Mention[] {
  const plan = (name: string) => (/^placement/i.test(name) ? 'placement' : name.toLowerCase());
  return [...sentence.matchAll(PLAN_NAMES)].map((m) => ({ plan: plan(m[0]), at: m.index }));
}

/** Each fee must belong to the plan it is given for, and each Yes or No to the plan it is said about. */
export function checkPlans(text: string, lines: string): string[] {
  return sentences(text).flatMap((sentence) => {
    const plans = plansNamed(sentence);
    return [...checkFees(sentence, plans), ...checkCells(sentence, plans, lines)];
  });
}

function checkFees(sentence: string, plans: Mention[]): string[] {
  // "the ₹25,000 plan" names a plan by its fee, so it says nothing about the plan named next to it.
  const amounts = [
    ...sentence.matchAll(/(?:₹|\brs\.?|\binr)\s*\d[\d,]*(?! (?:plan|option|one)\b)(?![\d,])/gi),
  ]
    .map((m) => ({ fee: facts(m[0])[0], at: m.index }))
    .filter(({ fee }) => Object.values(planFees).some((fees) => fees.includes(fee)));
  const different = plans.filter((p, i) => plans.findIndex((q) => q.plan === p.plan) === i);
  const inOrder = different.length === amounts.length; // "Standard and Placement Support cost ₹20,060 and ₹25,000"
  return amounts.flatMap(({ fee, at }, i) => {
    const nearest = [...plans].sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
    const plan = (inOrder ? different[i] : nearest)?.plan;
    if (!plan || planFees[plan].includes(fee)) return [];
    const owner = Object.keys(planFees).find((p) => planFees[p].includes(fee));
    return [`${fee} is the ${owner} fee, not the ${plan} fee`];
  });
}

/** Rows such as "Mock interviews | Standard (₹20,060 incl. GST): No | With Placement Support (...): Yes". */
function checkCells(sentence: string, plans: Mention[], lines: string): string[] {
  const rows = lines
    .split('\n')
    .map((line) => [...line.matchAll(/(standard|placement support)[^|:]*: (yes|no)\b/gi)])
    .filter((cells) => cells.length)
    .map((cells) => new Map(cells.map((c) => [plansNamed(c[1])[0].plan, /yes/i.test(c[2])])));
  if (rows.length !== 1) return []; // with several rows quoted we can't tell which one a sentence is about
  const [has] = rows;
  const wrong = (plan: string, part: string) => {
    const saysYes = !isNegative(part) && !/\b(?:except|lacks?|neither)\b/i.test(part);
    return has.has(plan) && has.get(plan) !== saysYes
      ? [`the table says ${saysYes ? 'No' : 'Yes'} for the ${plan} plan`]
      : [];
  };
  if (/\b(?:both|either|neither)(?: of)?(?: the)?(?: two)? plans?\b/i.test(sentence))
    return [...has.keys()].flatMap((plan) => wrong(plan, sentence));
  return plans.flatMap(({ plan, at }, i) => {
    if (COMPARES.test(sentence.slice(0, at))) return [];
    const from = i ? lastBreak(sentence, plans[i - 1].at, at) : 0;
    const to = plans[i + 1] ? lastBreak(sentence, at, plans[i + 1].at) : sentence.length;
    return from < 0 || to < 0 ? [] : wrong(plan, sentence.slice(from, to));
  });
}
/** Where one half of "Standard doesn't have it, but Placement Support does" ends. -1 if the halves can't be told apart. */
function lastBreak(sentence: string, from: number, to: number): number {
  const breaks = [...sentence.slice(from, to).matchAll(/[,;:]\s|\b(?:and|but|while|whereas|aur|lekin)\b/gi)];
  return breaks.length ? from + breaks.at(-1)!.index : -1;
}

const ACCELERATOR = /\baccelerator\b|\bstandard plan\b|\bplacement (?:support|plan)\b/i;
const MENTORSHIP = /\bmentorship\b/i;

export function checkProgram(text: string, cites: Cite[]): string[] {
  const about = [ACCELERATOR, MENTORSHIP].filter((program) => program.test(text));
  if (!about.length) return [];
  const errors: string[] = [];
  if (/\bfree\b/i.test(text)) errors.push('this program is not free');
  // Chapters 1 to 3 describe the company and its programs. Inside them, only the other program's section is wrong.
  const isGeneral = (c: Cite) =>
    /^[123](?:\.|$)/.test(c.section) && ![ACCELERATOR, MENTORSHIP].some((program) => program.test(c.title));
  const supports = (c: Cite) => {
    const named = programNearest(c);
    if (named) return about.includes(named);
    return isGeneral(c) || about.some((program) => program.test(c.title));
  };
  if (!cites.some(supports)) errors.push('quote the part about that program');
  return errors;
}
/** One line may describe both programs: "Our AI FDE Accelerator (a live 6-week program) and AI Mentorship". */
function programNearest({ doc, section, start, end }: Cite): RegExp | undefined {
  const { raw } = documents[doc].find((s) => s.id === section)!;
  const from = raw.lastIndexOf('\n', start) + 1;
  const to = raw.indexOf('\n', end);
  const line = raw.slice(from, to < 0 ? undefined : to);
  const distance = (program: RegExp) =>
    Math.min(
      ...[...line.matchAll(new RegExp(program, 'gi'))].map((m) =>
        Math.max(0, start - from - (m.index + m[0].length), m.index - (end - from)),
      ),
    );
  return [ACCELERATOR, MENTORSHIP]
    .map((program) => ({ program, far: distance(program) }))
    .filter(({ far }) => far < Infinity)
    .sort((a, b) => a.far - b.far)[0]?.program;
}

/** What a length of time is for, if the document gives it for a benefit and not for a whole program. */
const BENEFITS: { source: RegExp; claim: RegExp }[] = [
  { source: /\bsupport\b/i, claim: /\bsupport\b|\bwhatsapp\b|\bemail\b|\bmadad\b|सपोर्ट|सहायता|मदद/i },
  { source: /\binternship\b/i, claim: /\bintern(?:s|ship)?\b|इंटर्न/i },
];
const LENGTH = /(\d+|two|three|four|five|six|seven|eight|nine|ten)[\s-]*(week|month|year)s?\b/gi;
const WHOLE = 'mentorship|program(?:me)?|course|accelerator';
const FOR_THE_WHOLE = (length: string) =>
  new RegExp(
    `${length}(?:[\\s-]long)?,? (?:(?:personali[sz]ed|ai|live|full) )*(?:${WHOLE})\\b|` +
      `\\b(?:${WHOLE})\\b(?: program(?:me)?)? (?:itself )?(?:(?:lasts?|runs?|is|takes|goes|continues) )?` +
      `(?:(?:for|about|around|over|of|on|a|full|total) )*${length}(?! (?:of )?(?:priority )?support)`,
    'i',
  );

/** "6 months priority support" does not say how long the mentorship is. */
export function checkDurations(text: string, lines: string, personSaid: string): string[] {
  const cells = lines.split(/\n|\|/);
  return sentences(text).flatMap((sentence) =>
    [...sentence.matchAll(LENGTH)].flatMap((m) => {
      const [fact] = facts(m[0].replace('-', ' '));
      const stated = cells.filter((cell) => facts(cell.replace(/(\d)-(?=[a-z])/gi, '$1 ')).includes(fact));
      const benefit = BENEFITS.find(
        ({ source }) => stated.length && stated.every((cell) => source.test(cell)),
      );
      if (!benefit) return [];
      if (/^\W*(?:yes|haan|ji haan|हाँ)\b/i.test(sentence) && !benefit.claim.test(personSaid))
        return [
          `"yes" is wrong here: "${stated[0].trim()}" is not what they asked about. Say what it is for, and add a "missing" block for what they asked`,
        ];
      return benefit.claim.test(sentence) && !FOR_THE_WHOLE(m[0]).test(sentence)
        ? []
        : [`the quote gives "${m[0]}" for something else: "${stated[0].trim()}"`];
    }),
  );
}

/** In "18 Jan to 26 Feb", the first date is the start and the second is the end. */
export function checkDates(text: string, lines: string): string[] {
  const date = String.raw`(\d{1,2} [a-z]{3,9}|[a-z]{3,9} \d{1,2})(?:,? \d{4})?`;
  const ranges = [...lines.matchAll(new RegExp(`${date} ?(?:to|-|–) ?${date}`, 'gi'))]
    .map((m) => ({ start: facts(m[1])[0], end: facts(m[2])[0] }))
    .filter(({ start, end }) => /[a-z]/.test(start) && /[a-z]/.test(end));
  return text.split(/[;\n]|,\s|(?<=[.!?])\s|\b(?:and|but|to|until|till)\b/i).flatMap((part) => {
    const said = new Set(facts(part));
    const swapped = ranges.some(
      ({ start, end }) =>
        (/\b(?:start|begin|commence|shuru)/i.test(part) && said.has(end) && !said.has(start)) ||
        (/\b(?:end|finish|conclude|khatam)/i.test(part) && said.has(start) && !said.has(end)),
    );
    return swapped ? ['that is the other end of the date range'] : [];
  });
}
