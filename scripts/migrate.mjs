// Applies every file in db/migrations once, in name order. Safe to run on each deploy.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  if (process.env.VERCEL_ENV === 'production') throw new Error('DATABASE_URL is not set');
  console.log('DATABASE_URL is not set, skipping migrations');
  process.exit(0);
}
const dir = path.join(import.meta.dirname, '../db/migrations');
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('select pg_advisory_lock(724001)');
  await client.query(
    'create table if not exists migration (name text primary key, applied_at timestamptz default now())',
  );
  const done = new Set((await client.query('select name from migration')).rows.map((r) => r.name));
  for (const name of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (done.has(name)) continue;
    await client.query('begin');
    await client.query(fs.readFileSync(path.join(dir, name), 'utf8'));
    await client.query('insert into migration (name) values ($1)', [name]);
    await client.query('commit');
    console.log('applied', name);
  }
} finally {
  await client.end();
}
