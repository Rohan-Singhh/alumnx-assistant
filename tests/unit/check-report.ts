// Prints every claim the checker gets wrong. Run: npx tsx tests/unit/check-report.ts [file]
import fs from 'node:fs';
import { checkClaim } from '../../src/agent/check';
type Case = { ok: boolean; text: string; quotes: string[]; said?: string };
const cases: Case[] = JSON.parse(fs.readFileSync(process.argv[2] ?? 'tests/fixtures/claims.json', 'utf8'));
let blocked = 0,
  passed = 0;
for (const c of cases) {
  const r = checkClaim(c.text, c.quotes, 'kb', c.said ?? '');
  if (r.ok === c.ok) continue;
  if (c.ok) blocked++;
  else passed++;
  console.log(c.ok ? 'BLOCKED, BUT TRUE ' : 'PASSED, BUT FALSE', '|', c.text, '|', c.quotes, '|', r.errors);
}
console.log({
  good: cases.filter((c) => c.ok).length,
  blocked,
  false: cases.filter((c) => !c.ok).length,
  passed,
});
