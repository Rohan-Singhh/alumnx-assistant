// Keyword search (BM25) over the passages, in memory. Exact words, names and numbers are its strength.
import { words } from '../agent/check/text';
import { chunks, type Chunk } from './chunks';

const SMALL_WORDS = new Set(
  'a an the is are was be do does did i you we it to of in on for and or my me can will with this that at by from have has how what much many there any about if so your our be ye hai ka ki ke kya mein'.split(
    ' ',
  ),
);
const stem = (word: string) =>
  word.length > 4 ? word.replace(/(ings?|ed|es|s|ly)$/, '') : word.replace(/s$/, '');
const terms = (text: string) =>
  words(text)
    .filter((word) => !SMALL_WORDS.has(word))
    .map(stem);

const index = chunks.map((chunk) => {
  const counts = new Map<string, number>();
  // Headings and hints say what a passage is about, so they count for more than its text.
  const { path, hints, text } = chunk;
  const all = terms([text, path, path, path, hints, hints].join(' '));
  for (const term of all) counts.set(term, (counts.get(term) ?? 0) + 1);
  return { chunk, counts, length: all.length };
});
const averageLength = index.reduce((sum, entry) => sum + entry.length, 0) / index.length;

function rarity(term: string): number {
  const having = index.filter((entry) => entry.counts.has(term)).length;
  return Math.log(1 + (index.length - having + 0.5) / (having + 0.5));
}

/** Passages that share words with the question, best first. The message before it counts a little, for follow-ups. */
export function byKeywords(question: string, before = ''): Chunk[] {
  const weights = new Map(terms(before).map((term) => [term, 0.4]));
  for (const term of terms(question)) weights.set(term, 1);
  return index
    .map(({ chunk, counts, length }) => {
      let score = 0;
      for (const [term, weight] of weights) {
        const n = counts.get(term) ?? 0;
        score += (weight * rarity(term) * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * length) / averageLength));
      }
      return { chunk, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ chunk }) => chunk);
}
