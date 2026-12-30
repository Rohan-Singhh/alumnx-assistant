import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { readJobs } from '../../src/jobs/adapter';
import { extractText } from '../../src/jobs/extract';
import { parseLevel, parsePlace } from '../../src/jobs/fields';
import { rank, whyNot } from '../../src/jobs/rank';
import { yearsWorked } from '../../src/jobs/resume';
import { redact } from '../../src/jobs/redact';
import type { Compared } from '../../src/jobs/types';

const file = (name: string) =>
  new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, '../fixtures', name)));

test.each(['digital.pdf', 'resume.docx', 'resume.doc', 'owneronly.pdf'])('reads %s', async (name) => {
  expect((await extractText(file(name))).length).toBeGreaterThan(80);
});
test.each([
  ['scan.pdf', /scan/],
  ['locked.pdf', /password/],
  ['fake.pdf', /PDF|open|damaged/],
  ['trunc.pdf', /./],
  ['bomb.docx', /too large/],
  ['forged.docx', /too large/],
])('explains why it cannot read %s', async (name, message) => {
  await expect(extractText(file(name))).rejects.toMatchObject({
    code: 'bad_file',
    message: expect.stringMatching(message),
  });
});
test('a 2,000-page file is quick, because only eight pages are read', async () => {
  const started = Date.now();
  expect((await extractText(file('manypages.pdf'))).length).toBeLessThanOrEqual(20_000);
  expect(Date.now() - started).toBeLessThan(3000);
});

test.each([
  '+91 98765 43210',
  '098765-43210',
  '(080) 4123 4567',
  '9 8 7 6 5 4 3 2 1 0',
  '+1 (415) 555-2671',
  '९८७६५४३२१०',
  'asha [at] example [dot] com',
  'asha.verma@example.co.in',
  'asha AT example DOT com',
  'a s h a @ e x a m p l e . c o m',
])('removes %s', (text) => {
  expect(redact(`Contact ${text} now`)).toMatch(/\[(phone|email) removed\]/);
});
test.each([
  'Jul 2023 - Present',
  '2019 - 2023, CGPA 8.42',
  '01/2023 - 06/2024',
  'Codeforces 512 of 17,717; 70,000 orders',
  'Node 22.24.1 v18.19.0',
  'PIN 560001',
  '99.95% uptime, 8 services 10 regions 2021 2022',
  'Worked at Example with 3 people',
])('keeps %s', (text) => {
  expect(redact(text)).toBe(text);
});

test('overlapping jobs count once, internships half', () => {
  const now = new Date('2026-12-15');
  expect(
    yearsWorked(
      [
        { start: '2024-01', end: '2024-12', internship: false },
        { start: '2024-07', end: '2025-06', internship: false },
      ],
      now,
    ),
  ).toBe(1.5);
  expect(yearsWorked([{ start: '2026-01', end: 'present', internship: true }], now)).toBe(0.5);
  expect(yearsWorked([{ start: '2030-01', end: '2031-01', internship: false }], now)).toBe(0);
});

const J = (o: Partial<Compared>): Compared => ({
  title: 'Backend Engineer',
  url: 'https://x.example/1',
  location: 'Pune, India',
  ...o,
});
test('reads level and place from messy text', () => {
  expect(parseLevel(J({ experience: '2-4 years' }))).toEqual({ min: 2, max: 4 });
  expect(parseLevel(J({ description: 'Great team.\nMinimum 6+ years of experience.' }))).toEqual({
    min: 6,
    max: null,
  });
  expect(parseLevel(J({ title: 'Staff Engineer' }))?.min).toBe(5);
  expect(parseLevel(J({ description: 'Founded 12 years ago' }))).toBeNull();
  expect(parsePlace(J({ location: 'United States' })).abroad).toBe(true);
  expect(parsePlace(J({ location: 'Bangalore' }))).toMatchObject({
    cities: ['Bengaluru'],
    mode: 'office',
    abroad: false,
  });
  expect(parsePlace(J({ location: 'India', description: 'Fully remote team' })).mode).toBe('remote');
});
test('never shows a job the person cannot take', () => {
  const none = { cities: [] };
  expect(whyNot(J({ url: null }), 3, none)).toBe('no_link');
  expect(whyNot(J({ location: 'Seattle, United States' }), 3, none)).toBe('outside_india');
  expect(whyNot(J({ experience: '8+ years' }), 3, none)).toBe('too_senior');
  expect(whyNot(J({}), 3, { cities: ['Hyderabad'] })).toBe('wrong_city');
  expect(whyNot(J({}), 3, { cities: [], mode: 'remote' })).toBe('wrong_mode');
  expect(whyNot(J({ location: 'Remote' }), 3, { cities: ['Hyderabad'] })).toBeNull();
});
test.each<
  [string, Partial<Compared>, { cities: string[]; mode?: 'remote' | 'hybrid' | 'office' }, string | null]
>([
  ['hybrid means hybrid', { location: 'Remote, India' }, { cities: [], mode: 'hybrid' }, 'wrong_mode'],
  ['office means office', { location: 'Pune' }, { cities: [], mode: 'office' }, null],
  [
    '"hybrid search" is not a way of working',
    { location: 'Remote, India', description: 'We build hybrid search.' },
    { cities: [], mode: 'remote' },
    null,
  ],
  [
    '"remote teams" does not make an office job remote',
    { location: 'Pune', description: 'Work with remote teams.' },
    { cities: [], mode: 'remote' },
    'wrong_mode',
  ],
  ['another Indian city', { location: 'Lucknow' }, { cities: ['Pune'] }, 'wrong_city'],
  ['a town we do not know', { location: 'Hosur, India' }, { cities: ['Pune'] }, 'wrong_city'],
  ['a town we do not know, when asked for', { location: 'Hosur, India' }, { cities: ['Hosur'] }, null],
  ['only "India" is stated', { location: 'India' }, { cities: ['Pune'] }, 'place_unknown'],
  ['no place at all', { location: undefined }, { cities: ['Pune'] }, 'place_unknown'],
  ['no place at all, remote asked', { location: undefined }, { cities: [], mode: 'remote' }, 'place_unknown'],
  [
    '"not a remote role" is not remote',
    { location: 'Pune', description: 'This is not a remote role.' },
    { cities: [], mode: 'remote' },
    'wrong_mode',
  ],
  [
    '"no remote" is not remote',
    { location: 'On-site, no remote' },
    { cities: [], mode: 'remote' },
    'wrong_mode',
  ],
  ['Paris', { location: 'Paris' }, { cities: [] }, 'outside_india'],
  ['Brazil', { location: 'São Paulo, Brazil' }, { cities: [] }, 'outside_india'],
])('place: %s', (_, job, wants, expected) => {
  expect(whyNot(J(job), 3, wants)).toBe(expected);
});
test('a company’s age is not a requirement', () => {
  expect(parseLevel(J({ description: 'Acme has 20 years of experience in logistics.' }))).toBeNull();
  expect(parseLevel(J({ description: 'You need 3+ years of experience.' }))).toEqual({ min: 3, max: null });
});
const need = (skill: string, match: 'yes' | 'no' | 'close') => ({ skill, must: true, match });
test('ranks by fit, shows five at most, and never pads', () => {
  const me = { years: 3, city: 'Pune' };
  const good = J({
    title: 'Good',
    experience: '2-4 years',
    roleFit: 1,
    needs: [need('a', 'yes'), need('b', 'yes')],
  });
  const poor = J({
    title: 'Poor',
    experience: '2-4 years',
    roleFit: 0,
    needs: [need('a', 'no'), need('b', 'no')],
  });
  const r = rank([poor, good], me, { cities: [] });
  expect(r.top.map((x) => x.job.title)).toEqual(['Good']);
  expect(r.top[0].score).toEqual({ skills: 50, level: 25, role: 15, city: 10, total: 100 });
  expect(rank(Array(9).fill(good), me, { cities: [] }).top).toHaveLength(5);
  expect(rank([poor], me, { cities: [] })).toMatchObject({ top: [], close: [{ job: { title: 'Poor' } }] });
});
test('a vague post gets no number, and never hides the near misses', () => {
  const vague = J({ title: 'Vague', roleFit: 1 });
  const near = J({
    title: 'Near',
    experience: '2-4 years',
    roleFit: 0.6,
    needs: [need('a', 'yes'), need('b', 'no'), need('c', 'no'), need('d', 'no')],
  });
  const r = rank([vague, near, J({ title: 'Chef', roleFit: 0 })], { years: 3 }, { cities: [] });
  expect(r.top).toEqual([]);
  expect(r.close.map((x) => x.job.title)).toEqual(['Near']);
  expect(r.unscored.map((x) => x.job.title)).toEqual(['Vague']);
  expect(r.weak).toBe(1);
});
test('the total can be worked out from the points shown, also when a part is not stated', () => {
  const needs = [need('a', 'yes'), need('b', 'yes'), need('c', 'no')];
  const [all] = rank(
    [J({ experience: '2-4 years', roleFit: 1, needs })],
    { years: 3 },
    { cities: ['Pune'] },
  ).top;
  expect(all.score).toEqual({ skills: 33, level: 25, role: 15, city: 10, total: 83 });
  const [some] = rank([J({ roleFit: 1, needs })], { years: 3 }, { cities: ['Pune'] }).top;
  expect(some.score).toEqual({ skills: 33, role: 15, city: 10, total: Math.round((58 / 75) * 100) });
});

const text = (t: string) => ({ content: [{ type: 'text', text: t }] });
test('reads whatever shape the portal answers in', () => {
  const list = [
    {
      job_title: 'AI Engineer',
      apply_link: 'https://a.example/1',
      company: { name: 'X' },
      skills: ['Python'],
    },
  ];
  for (const r of [
    text(JSON.stringify(list)),
    text(`Found:\n\`\`\`json\n${JSON.stringify({ data: { results: list } })}\n\`\`\``),
    { structuredContent: { jobs: list } },
  ]) {
    expect(readJobs(r).jobs).toMatchObject([
      { title: 'AI Engineer', url: 'https://a.example/1', company: 'X', skills: ['Python'] },
    ]);
  }
  const written = readJobs(
    text(
      'Found 2 jobs:\n\n1. **React Developer** at Acme\n   Location: Pune\n   Link: https://a.example/11\n\n2. **[AI Engineer](https://a.example/12)**\n   Company: Beta\n   Location: Remote',
    ),
  );
  expect(written.jobs).toMatchObject([
    { title: 'React Developer', company: 'Acme', location: 'Pune' },
    { title: 'AI Engineer', company: 'Beta', url: 'https://a.example/12' },
  ]);
  expect(readJobs(text('No jobs found.')).shape).toBe('empty');
  expect(readJobs(text('{"jobs":[]}')).shape).toBe('empty');
  expect(
    readJobs(text('Something went sideways in the search service and here is a long message about it')).shape,
  ).toBe('unrecognised');
});
