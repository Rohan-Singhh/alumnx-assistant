import { expect, test } from 'vitest';
import { isKnownGap, checkClaim, checkUnquoted, isSafeQuestion } from '../../src/agent/check';
import { documents, planFees } from '../../src/knowledge/document';
import { safeTopic } from '../../src/agent/fixed-text';
import fresh from '../fixtures/claims-fresh.json';
import blind from '../fixtures/claims-blind.json';
import cases from '../fixtures/claims.json';

type Case = { ok: boolean; text: string; quotes: string[]; said?: string };
const run = (list: Case[]) =>
  list.map((c) => ({ ...c, got: checkClaim(c.text, c.quotes, 'kb', c.said ?? '').ok }));

// These are the measured limits of the check, not a claim that it is perfect. Lower them when it improves.
test('blocks false claims: none of 53 gets through', () => {
  const through = run(cases)
    .filter((c) => !c.ok && c.got)
    .map((c) => c.text);
  expect(through.length, through.join('\n')).toBe(0);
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
// Written by someone who saw only the document. First run: 21 of 30 false claims stopped, 23 of 30 true ones let through.
// The ones still wrong mostly mix two real quotes. `npm run check:claims -- tests/fixtures/claims-blind.json` lists them.
test('blind cases do not get worse', () => {
  const wrong = run(blind).filter((c) => c.ok !== c.got);
  expect(wrong.filter((c) => !c.ok).length).toBeLessThanOrEqual(8);
  expect(wrong.filter((c) => c.ok).length).toBeLessThanOrEqual(5);
});
test('a topic we treat as absent really is in neither document', () => {
  for (const doc of ['kb', 'overview'] as const)
    for (const s of documents[doc]) for (const l of s.lines) expect(isKnownGap(l.text)).toBe(false);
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
test.each([
  ['Right, the Standard plan is ₹15,000, not ₹20,060.', 'I heard Standard is ₹15,000?'],
  ['No problem, the Standard plan is ₹15,000.', 'So Standard is ₹15,000?'],
  ['It is not ₹20,060 but ₹15,000.', 'Is it ₹15,000 or ₹20,060?'],
])('cannot turn a correction around: %s', (text, said) => {
  expect(checkClaim(text, ['₹20,060 incl. GST'], 'kb', said).ok).toBe(false);
});
const unquoted = (text: string, said: string, data = '') => checkUnquoted(text, { data, said }).ok;
test('a sentence about a person or a job uses only what is known', () => {
  expect(
    unquoted(
      'You said you know Java and have 5 years of experience.',
      'I am a Java developer with 5 years experience',
    ),
  ).toBe(true);
  expect(unquoted('You asked about the Standard plan and then about jobs.', 'What does Standard cost?')).toBe(
    true,
  );
  expect(unquoted('You also know Kotlin.', 'I am a Java developer')).toBe(false);
  expect(unquoted('It pays ₹20 LPA.', 'does it pay ₹20 LPA?', 'J1: React Developer, Pune')).toBe(false);
  expect(unquoted('J1 is at Alumnx AI Labs.', '', 'J1: AI Engineer, Alumnx AI Labs')).toBe(true);
});
test('a sentence without a quote cannot say anything about Alumnx', () => {
  const said = 'I heard Standard is ₹5,000 and a job is guaranteed';
  expect(unquoted('Yes, the Standard plan is ₹5,000 and a job is guaranteed at the end.', said)).toBe(false);
  expect(unquoted('You said a job is guaranteed, and that is right.', said)).toBe(false);
  expect(
    isSafeQuestion(
      'Every student gets a guaranteed job after the Standard plan, so shall we get you started?',
    ),
  ).toBe(false);
  expect(isSafeQuestion('Did you know everyone gets placed?')).toBe(false);
  expect(isSafeQuestion('Are you asking about the Standard plan or the one with Placement Support?')).toBe(
    true,
  );
});
test('a missing topic or a question cannot smuggle in a claim', () => {
  expect(safeTopic('refunds')).toBe('refunds');
  expect(safeTopic('refunds are available for 30 days')).toBe('that');
  expect(isSafeQuestion('Which plan are you looking at?')).toBe(true);
  expect(isSafeQuestion('Did you know you can pay in instalments?')).toBe(false);
  expect(isSafeQuestion('It costs ₹10,000, okay?')).toBe(false);
});

const TRAINING =
  'Placement training and mock interviews | Standard (₹20,060 incl. GST): No | With Placement Support (₹25,000 incl. GST): Yes';
const FEES = ['₹20,060 incl. GST', '₹25,000 incl. GST'];
const SUPPORT = ['6 months priority support'];
const DATES = ['18 Jan to 26 Feb 2027'];
// Each false claim stands next to a true one that looks like it.
test.each<[boolean, string, string[]]>([
  [true, 'Standard costs ₹20,060 and Placement Support costs ₹25,000.', FEES],
  [false, 'Standard costs ₹25,000 and Placement Support costs ₹20,060.', FEES],
  [true, 'It is ₹20,060 for Standard, or ₹25,000 with Placement Support.', FEES],
  [false, 'It is ₹25,000 for Standard, or ₹20,060 with Placement Support.', FEES],
  [true, 'Placement Support is ₹4,940 more than Standard, at ₹25,000 against ₹20,060.', FEES],
  [true, 'The Standard plan does not include placement training and mock interviews.', [TRAINING]],
  [false, 'The Standard plan includes placement training and mock interviews.', [TRAINING]],
  [true, 'Mock interviews are not in Standard, but Placement Support has them.', [TRAINING]],
  [false, 'Mock interviews are in Standard, but Placement Support does not have them.', [TRAINING]],
  [true, 'Unlike Standard, Placement Support comes with mock interviews.', [TRAINING]],
  [false, 'Both plans include placement training and mock interviews.', [TRAINING]],
  [true, 'The mentorship comes with 6 months of priority support.', SUPPORT],
  [false, 'The mentorship lasts 6 months.', SUPPORT],
  [false, 'It is a 6-month mentorship with priority support.', SUPPORT],
  [true, 'The Accelerator starts on 18 Jan 2027 and ends on 26 Feb.', DATES],
  [false, 'The Accelerator starts on 26 Feb 2027.', DATES],
  [true, 'The 2 interns are announced by 6 January 2027.', ['The 2 interns are announced by 6 January.']],
  [false, 'The 2 interns are announced by 6 January 2026.', ['The 2 interns are announced by 6 January.']],
  [false, 'The 2 interns are announced by 9 January 2027.', ['The 2 interns are announced by 6 January.']],
  [false, 'The mentorship is a live 6-week program.', ['A live 6-week program']],
])('belongs to the right thing, %s: %s', (ok, text, quotes) => {
  expect(checkClaim(text, quotes, 'kb', '')).toMatchObject({ ok });
});
test('"yes" is not an answer about something else', () => {
  const text = 'Yes, the mentorship includes 6 months of priority support.';
  expect(checkClaim(text, SUPPORT, 'kb', 'Does the mentorship last 6 months?').ok).toBe(false);
  expect(checkClaim(text, SUPPORT, 'kb', 'Is there 6 months of support?').ok).toBe(true);
});
