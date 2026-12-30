// Puts the portal's own order next to ours for three made-up people, so a person can judge which is better.
// Usage: npm run eval:jobs      Needs GEMINI_API_KEY, ALUMNX_MCP_URL and DATABASE_URL. Costs about a cent.
import { randomUUID } from 'node:crypto';
import { matchNewResume } from '../src/jobs/match';
import { searchByResume } from '../src/jobs/portal';
import { redact } from '../src/jobs/redact';
import { config } from '../src/platform/config';
import { db } from '../src/platform/db';
import people from './profiles.json';

if (config.geminiBaseUrl)
  console.log('Running on stand-ins. This says nothing about the real portal or model.\n');
for (const [name, text] of Object.entries(people)) {
  const resume = redact(text);
  const raw = await searchByResume(resume);
  const ours = await matchNewResume(resume, {
    visitorId: randomUUID(), // nobody, so nothing is saved
    profile: {},
    nextRef: 1,
    spender: { pool: 'eval' },
    signal: AbortSignal.timeout(90_000),
    onStage: () => {},
  });
  console.log(`== ${name}\nThe portal's first five:`);
  for (const j of raw?.jobs.slice(0, 5) ?? [])
    console.log(`   ${[j.title, j.company, j.location, j.experience].filter(Boolean).join(' | ')}`);
  if (!raw) console.log('   no answer');
  console.log(`Ours: ${ours.text}`);
  for (const j of ours.jobs)
    console.log(
      `   ${j.score?.total ?? '--'}  ${[j.title, j.company, j.place, j.level].filter(Boolean).join(' | ')}` +
        `${j.missing.length ? `  (missing ${j.missing.join(', ')})` : ''}`,
    );
  console.log(`Left out: ${ours.removed?.map((r) => `${r.count} ${r.reason}`).join(', ') || 'none'}\n`);
}
await db().end();
