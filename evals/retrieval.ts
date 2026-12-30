// Does the keyword half of the search find the passage each answer needs? Runs in a second and calls no model.
// Usage: npm run eval:retrieval
import fs from 'node:fs';
import path from 'node:path';
import { words } from '../src/agent/check/text';
import { chunks } from '../src/knowledge/chunks';
import { byKeywords } from '../src/knowledge/keywords';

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

for (const [name, cases] of Object.entries({
  'the 40 questions': planned,
  'worded differently': reworded,
  'written without seeing the search': unseen,
})) {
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
const lost = [...planned, ...reworded]
  .flatMap((c) => c.needs)
  .filter((need) => !chunks.some((chunk) => has(chunk.text, need)));
console.log(
  `${chunks.length} chunks, longest about ${Math.round(Math.max(...chunks.map((c) => c.text.length)) / 4)} tokens. Quotes cut in half by a chunk border: ${lost.length}`,
  lost,
);
