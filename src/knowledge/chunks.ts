// Cuts each document into passages small enough to send, along the lines its author already drew.
import type { SourceDoc } from '../contracts';
import hints from '../../kb/search-hints.json';
import { documents, type Section } from './document';

export type Chunk = {
  id: string;
  doc: SourceDoc;
  /** Where it stands, such as "AI FDE Accelerator > The two plans". Searched and shown with the text. */
  path: string;
  text: string;
  /** Ways people ask about it, written by hand once. Searched, never sent to the model. */
  hints: string;
};
type Line = Section['lines'][number];

/** About 350 tokens. Enough for a table with its header, small enough to send four. */
const MAX_CHARS = 1400;
const MIN_CHARS = 200;

/**
 * One chunk per heading. A short one joins the next, and a long one is cut between lines, never inside one,
 * so a fee can't lose the plan it belongs to. A cut table repeats its header row.
 */
export function chunkSection(doc: SourceDoc, section: Section): Chunk[] {
  const groups: { heading?: string; lines: Line[] }[] = [{ lines: [] }];
  section.lines.forEach((line, i) => {
    if (line.kind === 'h' && i > 0) groups.push({ heading: line.text, lines: [] });
    else if (i > 0) groups.at(-1)!.lines.push(line);
  });

  const merged: typeof groups = [];
  for (const group of groups.filter((g) => g.lines.length)) {
    const previous = merged.at(-1);
    if (previous && size(previous.lines) < MIN_CHARS) {
      if (group.heading) previous.lines.push({ kind: 'h', text: group.heading });
      previous.lines.push(...group.lines);
      previous.heading ??= group.heading;
    } else merged.push(group);
  }

  return merged
    .flatMap(({ heading, lines }) => split(lines).map((part) => ({ heading, part })))
    .map(({ heading, part }, i) => {
      const path = heading ? `${section.title} > ${heading}` : section.title;
      return {
        id: `${doc}:${section.id}.${i + 1}`,
        doc,
        path,
        text: part.map((line) => line.text).join('\n'),
        hints: (hints as Record<string, string>)[path] ?? '',
      };
    });
}

const size = (lines: Line[]) => lines.reduce((sum, line) => sum + line.text.length + 1, 0);

function split(lines: Line[]): Line[][] {
  const parts: Line[][] = [[]];
  let header: Line | undefined;
  lines.forEach((line, i) => {
    const startsTable = line.kind === 'row' && lines[i - 1]?.kind !== 'row';
    if (startsTable) header = line;
    const part = parts.at(-1)!;
    if (part.length && size([...part, line]) > MAX_CHARS) {
      const continuesTable = line.kind === 'row' && !startsTable && header && header.text.length < 160;
      const saidBy = line.text.startsWith('“') ? part.splice(-1) : []; // a quote stays with its speaker
      parts.push(continuesTable ? [header!, line] : [...saidBy, line]);
    } else part.push(line);
  });
  return parts.filter((part) => part.length);
}

export const chunks: Chunk[] = (['kb', 'overview'] as const).flatMap((doc) =>
  documents[doc].flatMap((section) => chunkSection(doc, section)),
);
