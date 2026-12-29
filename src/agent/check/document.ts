import kbFile from '../../../kb/kb.json';
import overviewFile from '../../../kb/overview.json';
import type { Cite, SourceDoc } from '../../contracts';
import { tokenize, words, type Token } from './text';

type Line = { kind: string; text: string };
type Section = { id: string; title: string; lines: Line[]; raw: string; tokens: Token[]; joined: string };

const index = (sections: { id: string; title: string; lines: Line[] }[]): Section[] =>
  sections.map((s) => {
    const raw = s.lines.map((l) => l.text).join('\n');
    const tokens = tokenize(raw);
    return { ...s, raw, tokens, joined: ` ${tokens.map((t) => t.value).join(' ')} ` };
  });

export const documents: Record<SourceDoc, Section[]> = {
  kb: index(kbFile.sections),
  overview: index(overviewFile.sections),
};
export const kbVersion = kbFile.version;

/** The document exactly as the model reads it. */
export const asPrompt = (doc: SourceDoc) =>
  documents[doc].map((s) => `<section id="${s.id}" title="${s.title}">\n${s.raw}\n</section>`).join('\n');

type Located = { ok: true; cite: Cite; window: string } | { ok: false; reason: string };

/** Finds a quote in a document, ignoring spacing, commas and bullets. "..." may join two parts of one section. */
export function locate(quote: string, doc: SourceDoc): Located {
  const parts = quote
    .split(/…|\.{3,}/)
    .map(words)
    .filter((p) => p.length);
  const all = parts.flat();
  if (!all.length) return { ok: false, reason: 'the quote is empty' };
  if (all.length < 3 && !all.some((v) => /\d|@|\.\w/.test(v)))
    return { ok: false, reason: 'the quote is too short' };
  if (parts.length > 1 && parts.some((p) => p.length < 3))
    return { ok: false, reason: 'each part of the quote needs three words' };
  for (const section of documents[doc]) {
    const span = findParts(section, parts);
    if (!span) continue;
    const [start, end] = [section.tokens[span[0]].start, section.tokens[span[1]].end];
    const cite: Cite = {
      doc,
      section: section.id,
      title: section.title,
      start,
      end,
      text: section.raw.slice(start, end),
    };
    return { ok: true, cite, window: around(section, start, end, 2) };
  }
  return { ok: false, reason: 'the quote is not in the document' };
}

function findParts(section: Section, parts: string[][]): [number, number] | null {
  let from = 0;
  let first = -1;
  let last = -1;
  for (const part of parts) {
    const at = section.joined.indexOf(` ${part.join(' ')} `, from);
    if (at < 0) return null;
    const position = at === 0 ? 0 : section.joined.slice(0, at).trim().split(' ').length;
    if (first < 0) first = position;
    last = position + part.length - 1;
    from = at + part.join(' ').length + 1;
  }
  return [first, last];
}

/** The quoted lines plus `extra` lines on each side. */
export function around(section: Section, start: number, end: number, extra: number): string {
  let position = 0;
  const hit: number[] = [];
  section.lines.forEach((line, i) => {
    if (position <= end && position + line.text.length >= start) hit.push(i);
    position += line.text.length + 1;
  });
  return section.lines
    .slice(Math.max(0, hit[0] - extra), hit[hit.length - 1] + 1 + extra)
    .map((l) => l.text)
    .join('\n');
}

/** Each plan's own fees, read from the fee table. Catches a real amount given for the wrong plan. */
export const planFees: Record<string, string[]> = {};
export function planIn(text: string): string[] {
  const t = text.toLowerCase();
  const found = [];
  if (/placement (support|plan)/.test(t)) found.push('placement');
  if (/\bstandard\b/.test(t)) found.push('standard');
  if (/mentorship/.test(t)) found.push('mentorship');
  return found;
}
for (const section of documents.kb) {
  let inTable = false;
  for (const line of section.lines) {
    const cells = line.text.replace(/^\| | \|$/g, '').split(' | ');
    if (line.kind !== 'row') inTable = false;
    else if (/^fee/i.test(cells.at(-1)!)) inTable = true;
    else if (inTable)
      for (const plan of planIn(cells[0]).slice(0, 1))
        planFees[plan] = cells
          .at(-1)!
          .match(/₹\s?[\d,]+/g)!
          .map((f) => f.replace(/[,\s]/g, ''));
  }
}

/** Everyone named in the document. A sentence about one of them must quote a passage about that person. */
export const people = new Set(['vijender', 'pochampally']);
for (const line of documents.kb.find(
  (s) => s.title.toLowerCase().includes('success stories') && s.id.includes('.'),
)?.lines ?? []) {
  const name = line.text.match(
    /^\|?\s*((?:\p{Lu}\p{Ll}+ ){1,3}?)(?=(?:Artificial|SDE|GenAI|Frontend|Full Stack|AI|Python|GATE)\b)/u,
  )?.[1];
  for (const part of name?.trim().toLowerCase().split(' ') ?? []) people.add(part);
}
