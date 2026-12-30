// Search by meaning, so "how much do I shell out" finds the fee. Each passage is turned into numbers once and stored.
import { createHash } from 'node:crypto';
import { embed } from '../agent/provider';
import type { Spender } from '../costs/budget';
import { config } from '../platform/config';
import { db } from '../platform/db';
import { chunks, type Chunk } from './chunks';

let ready: Promise<number[][]> | undefined;

/** Every passage, closest in meaning first. */
export async function byMeaning(
  question: string,
  before: string,
  spender: Spender,
  signal?: AbortSignal,
): Promise<Chunk[]> {
  const text = `${before} ${question}`.trim();
  const known = recent.get(text);
  if (known) return known;
  const [closest] = await closestPassages([text], spender, signal);
  if (recent.size >= 200) recent.delete(recent.keys().next().value!);
  recent.set(text, closest);
  return closest;
}
/** Many people tap the same suggested question, and its answer needs the same passages. Kept only in memory. */
const recent = new Map<string, Chunk[]>();

/** The same for many questions in one request, which is what a test needs. */
export async function closestPassages(
  questions: string[],
  spender: Spender,
  signal?: AbortSignal,
): Promise<Chunk[][]> {
  ready ??= loadVectors(spender).catch((error) => {
    ready = undefined; // try again next time
    throw error;
  });
  const [passages, asked] = await Promise.all([
    ready,
    embed(
      questions.map((q) => q.slice(0, 1500)),
      'question',
      spender,
      signal,
    ),
  ]);
  return asked.map((vector) =>
    chunks
      .map((chunk, i) => ({ chunk, closeness: cosine(vector, passages[i]) }))
      .sort((a, b) => b.closeness - a.closeness)
      .map(({ chunk }) => chunk),
  );
}

/** Fifty passages fit in memory, so this needs no vector database. Only new or changed ones are sent to the model. */
async function loadVectors(spender: Spender): Promise<number[][]> {
  const texts = chunks.map((c) => `${c.path}\n${c.hints}\n${c.text}`);
  const keys = texts.map((text) =>
    createHash('sha256').update(`${config.embeddingModel}\n${text}`).digest('hex'),
  );
  const { rows } = await db().query('select key, vector from passage_vector where key = any($1)', [keys]);
  const known = new Map<string, number[]>(rows.map((row) => [row.key, row.vector]));
  const missing = keys.map((key, i) => ({ key, text: texts[i] })).filter(({ key }) => !known.has(key));
  if (missing.length) {
    // The cost of preparing the documents belongs to nobody's conversation.
    const vectors = await embed(
      missing.map((m) => m.text),
      'passage',
      { pool: spender.pool },
    );
    for (const [i, { key }] of missing.entries()) {
      known.set(key, vectors[i]);
      await db().query('insert into passage_vector (key, vector) values ($1, $2) on conflict do nothing', [
        key,
        vectors[i],
      ]);
    }
  }
  return keys.map((key) => known.get(key)!);
}

function cosine(a: number[], b: number[]): number {
  let [dot, lengthA, lengthB] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    lengthA += a[i] ** 2;
    lengthB += b[i] ** 2;
  }
  return dot / Math.sqrt(lengthA * lengthB || 1);
}
