// Picks the few passages a question needs, so the model never reads the whole Knowledge Base.
import type { Spender } from '../costs/budget';
import { errorTag, log } from '../platform/log';
import type { Chunk } from './chunks';
import { byKeywords } from './keywords';
import { byMeaning } from './meaning';

export const PASSAGES = 5;
type Options = { before?: string; exclude?: Set<string>; spender: Spender; signal?: AbortSignal };

/** Both searches vote. If the one by meaning fails, keywords alone still answer. */
export async function findPassages(question: string, options: Options): Promise<Chunk[]> {
  const { before = '', exclude, spender, signal } = options;
  const keywords = byKeywords(question, before);
  if (!keywords.length && question.trim().split(/\s+/).length < 4) return []; // "hi", "ok thanks"
  const meaning = await byMeaning(question, before, spender, signal).catch((error) => {
    log('meaning_search_failed', { error: errorTag(error) });
    return [];
  });
  return combine([keywords, meaning])
    .filter((chunk) => !exclude?.has(chunk.id))
    .slice(0, PASSAGES);
}

/** Adds up 1 / (15 + rank) from each list, so a passage both searches like comes first. */
export function combine(lists: Chunk[][]): Chunk[] {
  const scores = new Map<Chunk, number>();
  for (const list of lists) {
    list.forEach((chunk, rank) => scores.set(chunk, (scores.get(chunk) ?? 0) + 1 / (15 + rank)));
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([chunk]) => chunk);
}

/** The passages as the model reads them. */
export const asPrompt = (passages: Chunk[]) =>
  passages.map((p) => `<passage source="${p.doc}" about="${p.path}">\n${p.text}\n</passage>`).join('\n');
