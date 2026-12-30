import { expect, test, vi } from 'vitest';
import hints from '../../kb/search-hints.json';
import { chunks } from '../../src/knowledge/chunks';
import { documents } from '../../src/knowledge/document';
import { byKeywords } from '../../src/knowledge/keywords';
import { isSmallTalk } from '../../src/knowledge/search';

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
test('only greetings and thanks skip the search', () => {
  for (const text of ['hi', 'Hello there!', 'ok, thanks', 'Thank you so much 🙏', 'नमस्ते', '👍', '?'])
    expect(isSmallTalk(text), text).toBe(true);
  for (const text of [
    'Fees?',
    'Duration?',
    'Tuition?',
    'And eligibility?',
    'फीस कितनी है?',
    'kitna lagega',
    'ok, fees?',
    'yes',
  ])
    expect(isSmallTalk(text), text).toBe(false);
});
test('once a document covers refunds, the assistant can find and say it', async () => {
  const quote = 'A full refund is given up to 7 days before the first class';
  vi.resetModules();
  vi.doMock('../../kb/kb.json', async (original) => {
    const { default: kb } = await original<{ default: { sections: object[] } }>();
    const lines = [
      { kind: 'h', text: '7. Refund policy' },
      { kind: 'p', text: `${quote}.` },
    ];
    return { default: { ...kb, sections: [...kb.sections, { id: '7', title: 'Refund policy', lines }] } };
  });
  const { byKeywords: search } = await import('../../src/knowledge/keywords');
  const { checkClaim, isKnownGap } = await import('../../src/agent/check');
  vi.doUnmock('../../kb/kb.json');
  expect(search('Can I get a refund?')[0].text).toContain(quote);
  expect(isKnownGap('refunds')).toBe(false);
  expect(isKnownGap('discounts')).toBe(true);
  expect(checkClaim('You get a full refund up to 7 days before the first class.', [quote], 'kb', '').ok).toBe(
    true,
  );
});
