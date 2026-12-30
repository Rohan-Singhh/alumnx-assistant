// Runs the whole app with no keys: a rule-based stand-in for Gemini and a jobs portal with made-up companies.
import { execFileSync, spawn } from 'node:child_process';
import { startGemini } from '../tests/fakes/gemini';
import { startPortal } from '../tests/fakes/portal';

const [gemini, portal] = await Promise.all([startGemini(0, 700), startPortal()]);
const env = {
  ...process.env,
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/assistant',
  SESSION_SECRET: 'only-for-the-local-demo',
  DEMO: 'yes',
  GEMINI_API_KEY: 'none',
  GEMINI_BASE_URL: gemini.url,
  ALUMNX_MCP_URL: portal.url,
};
execFileSync('node', ['scripts/migrate.mjs'], { env, stdio: 'inherit' });
console.log('Demo mode: answers follow simple rules, and the jobs are made up.');
const app = spawn('npx', ['next', 'dev', ...process.argv.slice(2)], { env, stdio: 'inherit' });
app.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => app.kill('SIGINT'));
