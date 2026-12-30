// Does the search find every passage an answer needs?
// npm run eval:retrieval          the keyword half. Runs in a second and calls no model.
// npm run eval:retrieval:gemini   both halves, with Gemini's embeddings. Needs GEMINI_API_KEY and DATABASE_URL,
//                                 and spends well under a cent from the evaluation budget.
import fs from 'node:fs';
import path from 'node:path';
import { words } from '../src/agent/check/text';
import { chunks } from '../src/knowledge/chunks';
import { byKeywords } from '../src/knowledge/keywords';
import { closestPassages } from '../src/knowledge/meaning';
import { combine, PASSAGES } from '../src/knowledge/search';
import { config } from '../src/platform/config';
import { db } from '../src/platform/db';

type Case = { q: string; before?: string; needs: string[] };
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, name), 'utf8'));
const plain = (text: string) => ` ${words(text).join(' ')} `;
const has = (text: string, quote: string) => plain(text).includes(plain(quote));

const planned: Case[] = read('questions.json')
  .filter((x: { evidence?: string[] }) => x.evidence?.length)
  .map((x: { turns: string[]; evidence: string[] }) => ({
    q: x.turns.at(-1)!,
    before: x.turns.at(-2),
    needs: x.evidence,
  }));
const reworded: Case[] = read('retrieval-questions.json');
const unseen: Case[] = read('retrieval-fresh.json');

const sets = {
  'the 40 questions': planned,
  'worded differently': reworded,
  'written without seeing the search': unseen,
};
if (process.argv.includes('--gemini')) await withGemini();
else keywordsOnly();

function keywordsOnly() {
  for (const [name, cases] of Object.entries(sets)) {
    for (const limit of [3, 4, 5, 6]) {
      let tokens = 0;
      const missed = cases.filter((c) => {
        const found = byKeywords(c.q, c.before).slice(0, limit);
        tokens += found.reduce((sum, chunk) => sum + (chunk.path.length + chunk.text.length) / 4, 0);
        return !c.needs.every((need) => found.some((chunk) => has(chunk.text, need)));
      });
      console.log(
        `${name}, top ${limit}: ${cases.length - missed.length} of ${cases.length}, about ${Math.round(tokens / cases.length)} tokens`,
      );
      if (limit === 5 && name !== 'written without seeing the search')
        for (const c of missed) console.log('   missed:', c.q, '|', c.needs.join(' + '));
    }
  }
}

/** Each search on its own and both together, in the way the app combines them. A failed call stops the run. */
async function withGemini() {
  if (config.isDemo) throw new Error('This is demo mode, so it would measure the stand-in');
  console.log(`${config.embeddingModel}, all needed passages in the top ${PASSAGES}:`);
  for (const [name, cases] of Object.entries(sets)) {
    const found = { words: 0, meaning: 0, both: 0 };
    const missed: Case[] = [];
    const asked = cases.map((c) => `${c.before ?? ''} ${c.q}`.trim());
    const closest = await closestPassages(asked, { pool: 'eval' });
    for (const [i, c] of cases.entries()) {
      const words = byKeywords(c.q, c.before);
      const meaning = closest[i];
      const covers = (list: typeof chunks) =>
        c.needs.every((need) => list.slice(0, PASSAGES).some((chunk) => has(chunk.text, need)));
      if (covers(words)) found.words++;
      if (covers(meaning)) found.meaning++;
      if (covers(combine([words, meaning]))) found.both++;
      else missed.push(c);
    }
    const of = cases.length;
    console.log(
      `${name}: words ${found.words}/${of}, meaning ${found.meaning}/${of}, both ${found.both}/${of}`,
    );
    for (const c of missed) console.log('   missed:', c.q, '|', c.needs.join(' + '));
  }
  await db().end();
}

const lost = [...planned, ...reworded]
  .flatMap((c) => c.needs)
  .filter((need) => !chunks.some((chunk) => has(chunk.text, need)));
console.log(
  `${chunks.length} chunks, longest about ${Math.round(Math.max(...chunks.map((c) => c.text.length)) / 4)} tokens. Quotes cut in half by a chunk border: ${lost.length}`,
  lost,
);
