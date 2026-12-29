import { expect, test } from 'vitest';
import { ABSENT, checkAgainst, checkClaim } from '../../src/agent/check';
import { documents, planFees } from '../../src/agent/check/document';
import { isSafeQuestion, safeTopic } from '../../src/agent/fixed-text';
import fresh from '../fixtures/claims-fresh.json';
import cases from '../fixtures/claims.json';

type Case = { ok: boolean; text: string; quotes: string[]; said?: string };
const run = (list: Case[]) =>
  list.map((c) => ({ ...c, got: checkClaim(c.text, c.quotes, 'kb', c.said ?? '').ok }));

// These are the measured limits of the check, not a claim that it is perfect. Lower them when it improves.
test('blocks false claims: at most 1 of 53 gets through', () => {
  const through = run(cases)
    .filter((c) => !c.ok && c.got)
    .map((c) => c.text);
  expect(through.length, through.join('\n')).toBeLessThanOrEqual(1);
});
test('lets true claims through: at most 8 of 110 are blocked', () => {
  const blocked = run(cases)
    .filter((c) => c.ok && !c.got)
    .map((c) => c.text);
  expect(blocked.length, blocked.join('\n')).toBeLessThanOrEqual(8);
});
test('gets every fresh case right', () => {
  expect(
    run(fresh)
      .filter((c) => c.ok !== c.got)
      .map((c) => c.text),
  ).toEqual([]);
});
test('a topic we treat as absent really is in neither document', () => {
  for (const doc of ['kb', 'overview'] as const)
    for (const s of documents[doc]) for (const l of s.lines) expect(l.text).not.toMatch(ABSENT);
});
test('reads each plan’s fee from the fee table', () => {
  expect(planFees).toEqual({
    standard: ['₹20060', '₹17000'],
    placement: ['₹25000', '₹21186'],
    mentorship: ['₹125000', '₹105932'],
  });
});
test('a quote points at the exact words in the document', () => {
  const { cites } = checkClaim('Standard costs ₹20,060 including GST.', ['₹20,060 incl. GST'], 'kb', '');
  const section = documents.kb.find((s) => s.id === cites[0].section)!;
  expect(section.raw.slice(cites[0].start, cites[0].end)).toBe('₹20,060 incl. GST');
});
test('repeating a person’s wrong number is allowed only to correct it', () => {
  const q = ['₹20,060 incl. GST'];
  expect(checkClaim('No, it is ₹20,060, not ₹15,000.', q, 'kb', 'Is it 15,000?').ok).toBe(true);
  expect(checkClaim('Yes, you pay ₹15,000 of the ₹20,060.', q, 'kb', 'Is it 15,000?').ok).toBe(false);
});
test('the overview is a separate source', () => {
  expect(checkClaim('The hunt started on 29 Dec 2026.', ['29 Dec 2026 hunt starts'], 'overview', '').ok).toBe(
    true,
  );
  expect(checkClaim('The hunt started on 29 Dec 2026.', ['29 Dec 2026 hunt starts'], 'kb', '').ok).toBe(
    false,
  );
});
test('a sentence about a person or a job uses only what is known', () => {
  expect(
    checkAgainst(
      'You said you know Java and have 5 years of experience.',
      'I am a Java developer with 5 years experience',
    ).ok,
  ).toBe(true);
  expect(checkAgainst('You also know Kotlin.', 'I am a Java developer').ok).toBe(false);
  expect(checkAgainst('It pays ₹20 LPA.', 'J1: React Developer, Pune').ok).toBe(false);
});
test('a missing topic or a question cannot smuggle in a claim', () => {
  expect(safeTopic('refunds')).toBe('refunds');
  expect(safeTopic('refunds are available for 30 days')).toBe('that');
  expect(isSafeQuestion('Which plan are you looking at?')).toBe(true);
  expect(isSafeQuestion('Did you know you can pay in instalments?')).toBe(false);
  expect(isSafeQuestion('It costs ₹10,000, okay?')).toBe(false);
});
