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
  ready ??= loadVectors(spender).catch((error) => {
    ready = undefined; // try again next time
    throw error;
  });
  const [passages, asked] = await Promise.all([
    ready,
    embed(
      `task: question answering | query: ${before ? `${before} ` : ''}${question}`.slice(0, 1500),
      spender,
      signal,
    ),
  ]);
  return chunks
    .map((chunk, i) => ({ chunk, closeness: cosine(asked, passages[i]) }))
    .sort((a, b) => b.closeness - a.closeness)
    .map(({ chunk }) => chunk);
}

/** Fifty passages fit in memory, so this needs no vector database. Only new or changed ones are sent to the model. */
async function loadVectors(spender: Spender): Promise<number[][]> {
  const texts = chunks.map((c) => `title: ${c.path} | text: ${c.hints}\n${c.text}`);
  const keys = texts.map((text) =>
    createHash('sha256').update(`${config.embeddingModel}\n${text}`).digest('hex'),
  );
  const { rows } = await db().query('select key, vector from passage_vector where key = any($1)', [keys]);
  const known = new Map<string, number[]>(rows.map((row) => [row.key, row.vector]));
  // The cost of preparing the documents belongs to nobody's conversation.
  const indexing: Spender = { pool: spender.pool };
  const missing = keys.map((key, i) => ({ key, text: texts[i] })).filter(({ key }) => !known.has(key));
  for (let i = 0; i < missing.length; i += 10) {
    await Promise.all(
      missing.slice(i, i + 10).map(async ({ key, text }) => {
        const vector = await embed(text, indexing);
        known.set(key, vector);
        await db().query('insert into passage_vector (key, vector) values ($1, $2) on conflict do nothing', [
          key,
          vector,
        ]);
      }),
    );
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
