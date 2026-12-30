import { expect, test } from 'vitest';
import hints from '../../kb/search-hints.json';
import { chunks } from '../../src/knowledge/chunks';
import { documents } from '../../src/knowledge/document';
import { byKeywords } from '../../src/knowledge/keywords';

test('every line of both documents is in some passage', () => {
  for (const doc of ['kb', 'overview'] as const) {
    const all = chunks
      .filter((c) => c.doc === doc)
      .map((c) => `${c.path}\n${c.text}`)
      .join('\n');
    for (const section of documents[doc])
      for (const line of section.lines.slice(1)) expect(all).toContain(line.text);
  }
});
test('passages are small', () => {
  expect(Math.max(...chunks.map((c) => c.text.length))).toBeLessThanOrEqual(1700);
});
test('a cut table keeps its header, and a quote keeps its speaker', () => {
  const weeks = chunks.filter(
    (c) => c.path.endsWith('Curriculum, week by week') && c.text.includes('| Week '),
  );
  expect(weeks.length).toBeGreaterThan(1);
  for (const c of weeks.filter((w) => /\| Week \d/.test(w.text))) expect(c.text).toMatch(/^\| Week \| Theme/);
  for (const c of chunks.filter((x) => x.path === 'Success stories')) expect(c.text).not.toMatch(/^“/);
});
test('every hint belongs to a passage that exists', () => {
  const paths = new Set(chunks.map((c) => c.path));
  expect(Object.keys(hints).filter((path) => !paths.has(path))).toEqual([]);
});
test('a follow-up is searched together with the message before it', () => {
  const paths = byKeywords('and for the other one?', 'What does the Standard plan cost?')
    .slice(0, 5)
    .map((c) => c.path);
  expect(paths).toContain('Our programs and curriculum');
});
