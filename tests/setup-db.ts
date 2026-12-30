import { randomUUID } from 'node:crypto';
import { TEST_DATABASE_URL } from './global-setup';
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.SESSION_SECRET = 'test-secret';
process.env.GEMINI_API_KEY = 'test';
const { db } = await import('../src/platform/db');
export { db };
export const newVisitor = async () =>
  (await db().query('insert into visitor (session_hash) values ($1) returning id', [randomUUID()])).rows[0]
    .id as string;
export const many = <T>(n: number, run: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: n }, (_, i) => run(i)));
export const clear = () =>
  db().query('truncate visitor, budget_day, model_call, rate_bucket, portal_cache cascade');
