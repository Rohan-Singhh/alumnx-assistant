// The gate every reply passes through. The model decides what to say; this decides what gets sent.
import type { Cite, SourceDoc } from '../../contracts';
import { around, documents, locate, people } from '../../knowledge/document';
import { checkDates, checkDurations, checkPlans, checkProgram } from './belongs';
import { facts, isEnglish, isNegative, names, sentences, words } from './text';

type Check = { ok: boolean; errors: string[]; cites: Cite[] };

/** Asked about often. One counts as a gap only while neither document mentions it, so a new policy is used at once. */
const OFTEN_ASKED = [
  /\b(?:instal?l?ments?|emis?|in (?:\d |two |three |four )?parts)\b|किस्त/i,
  /\b(?:refund\w*|money[ -]back)\b/i,
  /\bdiscounts?\b/i,
  /\bscholarships?\b/i,
  /\brecord(?:ed|ing|ings)\b/i,
  /\blifetime\b/i,
  /\boptional\b/i,
];
const everything = Object.values(documents)
  .flatMap((sections) => sections.map((section) => section.raw))
  .join('\n');
const GAPS = OFTEN_ASKED.filter((topic) => !topic.test(everything));
export const isKnownGap = (text: string) => GAPS.some((topic) => topic.test(text));

const COMMON = new Set(
  'alumnx ai labs lab fde ist gst accelerator i llm llms rag mcp whatsapp knowledge base assistant standard placement support plan mentorship personalised'.split(
    ' ',
  ),
);
const SMALL_WORDS = new Set(
  'the and for are you your with that this from have has not can will our who what when they them his her its was were been into also about there here which their more than'.split(
    ' ',
  ),
);

/** A claim about Alumnx, with the exact words it relies on. */
export function checkClaim(text: string, quotes: string[], doc: SourceDoc, personSaid: string): Check {
  if (!quotes.length) return { ok: false, errors: ['give the exact words you relied on'], cites: [] };
  const found = quotes.map((quote) => ({ quote, ...locate(quote, doc) }));
  const errors = found.flatMap((f) => (f.ok ? [] : [`${f.reason}: "${f.quote}"`]));
  const located = found.flatMap((f) => (f.ok ? [f] : []));
  if (errors.length) return { ok: false, errors, cites: [] };

  const cites = located.map((l) => l.cite);
  const quoted = cites.map((c) => c.text).join('\n');
  const lines = cites
    .map((c) =>
      around(
        documents[c.doc].find((s) => s.id === c.section)!,
        c.start,
        c.end,
        0,
      ),
    )
    .join('\n');
  const said = deniedWords(text, personSaid);

  if (isKnownGap(text)) errors.push('the document does not cover this topic, so use "missing"');
  errors.push(...checkFacts(text, quoted, lines, said));
  errors.push(...checkNames(text, located.map((l) => `${l.window}\n${l.cite.title}`).join('\n'), said));
  errors.push(...checkDirection(text, quoted, lines, said));
  errors.push(...checkPlans(text, lines), ...checkProgram(text, cites));
  errors.push(...checkDurations(text, lines, personSaid), ...checkDates(text, lines));
  if (isEnglish(text) && !sharesWords(text, quoted) && !facts(text).length)
    errors.push('the quote is about something else');
  return { ok: !errors.length, errors, cites };
}

/**
 * A sentence about the person or about jobs. It carries no quote, so it may not say anything about Alumnx itself.
 * `data` is what the resume and the portal say. `said` is what the person typed, which may be wrong.
 */
export function checkUnquoted(text: string, { data, said }: { data: string; said: string }): Check {
  const errors: string[] = [];
  const known = `${data}\n${said}`;
  const have = new Set(facts(known).map(withoutUnit));
  for (const fact of facts(text)) {
    const isKnownFact = fact.startsWith('₹') ? facts(data).includes(fact) : have.has(withoutUnit(fact));
    if (!isKnownFact) errors.push(`"${fact}" was not stated`);
  }
  const knownWords = new Set(words(known));
  for (const name of names(text))
    if (!isKnown(name, knownWords, known)) errors.push(`"${name}" was not stated`);
  for (const sentence of sentences(text)) {
    const repeatsThePerson = /^\W*you (said|told me|asked|mentioned|wanted)\b/i.test(sentence);
    const claim =
      sentence.match(PROMISE)?.[0] ?? (repeatsThePerson ? undefined : sentence.match(ABOUT_ALUMNX)?.[0]);
    if (claim && !data.toLowerCase().includes(claim.toLowerCase()))
      errors.push(`"${claim}" needs a "kb" block with a quote`);
  }
  return { ok: !errors.length, errors, cites: [] };
}
/** Words that only a quoted document may back up. */
const PROMISE = /\bguarantee\w*|\bcertificate|\bfree\b|\brefund\w*|\binstal?l?ments?\b|\bdiscounts?\b/i;
const ABOUT_ALUMNX =
  /\balumnx\b|\bvijender\b|\baccelerator\b|\bmentorship\b|\bstandard plan\b|\bplacement\b|\bcohort\b|\binternship\b|\btalent hunt\b|\bfees?\b/i;

/** A question back to the person. It has to be only a question, with no claim tucked inside. */
export function isSafeQuestion(text: string): boolean {
  const startsLikeOne =
    /^(which|what|when|where|who|how|do|does|are|is|would|want|should|shall|can|could|have|or|kya|kaun|kaunsa|aap|क्या|कौन)\b|^(क्या|कौन)/i;
  return (
    startsLikeOne.test(text) &&
    /\?$/.test(text) &&
    text.length <= 160 &&
    !/[.!]\s/.test(text) &&
    !facts(text).length &&
    !PROMISE.test(text) &&
    !isKnownGap(text) &&
    !EVERYONE.test(text)
  );
}

const withoutUnit = (fact: string) => fact.replace(/^₹|[a-z%]+$/g, '');

/**
 * Words the person used that a reply may repeat only to deny them, so only right after "not":
 * "It is ₹20,060, not ₹15,000."
 */
function deniedWords(text: string, personSaid: string): Set<string> {
  const denied = [
    ...text.matchAll(/\b(?:not|isn['’]t|wasn['’]t)\s+(.{1,40}?)(?=[,.;:!?](?:\s|$)|\s+but\b|$)/gi),
    ...text.matchAll(/(\S+(?:\s\S+)?)\s+(?:nahi|नहीं)/gi),
  ]
    .map((match) => match[1])
    .join('\n');
  const spoken = new Set([...facts(personSaid), ...words(personSaid)]);
  return new Set([...facts(denied), ...words(denied)].filter((value) => spoken.has(value)));
}

function checkFacts(text: string, quoted: string, lines: string, said: Set<string>): string[] {
  const inQuote = facts(quoted);
  const have = new Set(inQuote);
  // Dates and counts may come from the rest of the quoted line. Money must be in the quote itself.
  for (const f of facts(lines)) if (!f.startsWith('₹')) have.add(f);
  // "4 to 5 hours" also supports a 4 or a 5, and "1 to 8 years" supports a 3.
  for (const m of lines.matchAll(/\b(\d{1,2})\s*(?:to|-|–)\s*(\d{1,2})\b/g)) {
    for (let n = Number(m[1]); n <= Number(m[2]) && Number(m[2]) - Number(m[1]) <= 10; n++)
      have.add(String(n));
  }
  // The one sum we allow: the difference or total of two quoted amounts.
  const money = inQuote.filter((f) => f.startsWith('₹')).map((f) => Number(f.slice(1)));
  for (const a of money)
    for (const b of money) {
      if (a > b) have.add(`₹${a - b}`);
      if (a !== b) have.add(`₹${a + b}`);
    }
  const impliedYears = yearsOf(text, have);
  const phone = inQuote.filter((f) => /^\d+$/.test(f)).join('');
  const bare = new Set([...have].filter((f) => !f.startsWith('₹') && !f.endsWith('%')).map(withoutUnit));
  return facts(text)
    .filter((f) => !have.has(f) && !impliedYears.has(f) && !said.has(f) && !said.has(withoutUnit(f)))
    .filter((f) => f.startsWith('₹') || f.endsWith('%') || !(bare.has(withoutUnit(f)) && sameUnit(f, have)))
    .filter((f) => !(/^\d{5,}$/.test(f) && phone.includes(f)))
    .map((f) => `"${f}" is not in the quote`);
}
/**
 * The document often writes "6 January" with no year. A reply may add it if that date is in the quote
 * and the document only ever puts one year next to that month.
 */
function yearsOf(text: string, have: Set<string>): Set<string> {
  const years = new Set<string>();
  for (const m of text.matchAll(DATE_WITH_YEAR)) {
    const [date] = facts(m[1]);
    const month = date?.match(/[a-z]+$/)?.[0];
    if (month && have.has(date) && YEAR_OF_MONTH.get(month) === m[2]) years.add(m[2]);
  }
  return years;
}
const DATE_WITH_YEAR = /\b(\d{1,2} [a-z]{3,9}|[a-z]{3,9} \d{1,2}),? (20\d\d)\b/gi;
/** The year next to each month, or null where the document uses more than one. */
const YEAR_OF_MONTH = new Map<string, string | null>();
for (const m of everything.matchAll(DATE_WITH_YEAR)) {
  const month = facts(m[1])[0]?.match(/[a-z]+$/)?.[0];
  if (month) YEAR_OF_MONTH.set(month, (YEAR_OF_MONTH.get(month) ?? m[2]) === m[2] ? m[2] : null);
}

/** "6" may support "6weeks" if the source has no other unit for it. */
function sameUnit(fact: string, have: Set<string>) {
  const unit = fact.match(/[a-z]+$/)?.[0];
  if (!unit) return true;
  const units = [...have]
    .filter((h) => withoutUnit(h) === withoutUnit(fact))
    .map((h) => h.match(/[a-z]+$/)?.[0]);
  return units.some((u) => !u);
}

function checkNames(text: string, near: string, said: Set<string>): string[] {
  const known = new Set(words(near));
  const mentioned = words(text)
    .map((w) => w.replace(/'s$/, ''))
    .filter((w) => people.has(w));
  return [...new Set([...names(text), ...mentioned])]
    .filter((n) => !COMMON.has(n) && !said.has(n) && !isKnown(n, known, near))
    .map((n) => `"${n}" is not near the quote`);
}
const isKnown = (name: string, known: Set<string>, text: string) =>
  COMMON.has(name) ||
  known.has(name) ||
  known.has(name.replace(/('s|s)$/, '')) ||
  known.has(`${name}s`) ||
  text.toLowerCase().replace(/[\s-]/g, '').includes(name);

const LIMITED =
  /\btop \d+|\bdeserving\b|\bonly\b|\blimited\b|\beligible\b|\bif (?:you|they)(?:['’]re| are) \w+/i;
const EVERYONE =
  /\b(everyone|everybody|all|anyone|always|sabko|sabhi|(?:every|each)(?! (?:cohort|batch|day|week\w*|month|session)\b))\b/i;

function checkDirection(text: string, quoted: string, lines: string, said: Set<string>): string[] {
  const errors: string[] = [];
  const quotedFacts = new Set(facts(quoted));
  if ([...said].some((word) => quotedFacts.has(word))) errors.push('you deny something the quote says');
  const row = /: (Yes|No)\b/;
  if (row.test(lines) && !row.test(quoted)) errors.push('quote the Yes or No cell too');
  const mixed = /: Yes\b/.test(quoted) && /: No\b/.test(quoted);
  const claimIsNegative = sentences(text).some(isNegative);
  if (!mixed && isNegative(quoted) && !claimIsNegative)
    errors.push('the quote says no, but your sentence does not');
  if (!mixed && !isNegative(quoted) && claimIsNegative && !said.size)
    errors.push('your sentence says no, but the quote does not');
  if (EVERYONE.test(text) && LIMITED.test(quoted) && !LIMITED.test(text))
    errors.push('the quote covers only some people, not everyone');
  // Words that change what a person may expect. The document has to say them too.
  for (const word of [/guarantee/i, /\bunlimited\b/i]) {
    if (word.test(text) && !word.test(quoted))
      errors.push(`the quote does not say "${text.match(word)![0].toLowerCase()}"`);
  }
  if (/\bonly\b/i.test(text) && !/\bonly\b|\blimited\b|: No\b|\bdeserving\b|\btop \d/i.test(lines))
    errors.push('the quote does not say "only"');
  return errors;
}

function sharesWords(a: string, b: string) {
  const stems = (t: string) =>
    new Set(
      words(t)
        .filter((v) => v.length >= 3 && !SMALL_WORDS.has(v))
        .map((v) => v.slice(0, 5)),
    );
  const right = stems(b);
  return [...stems(a)].some((v) => right.has(v));
}
