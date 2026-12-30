// Applies every file in db/migrations once, in name order. Runs before each production build.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { VERCEL_ENV } = process.env;
const DATABASE_URL = process.env.DATABASE_URL || process.env.STORAGE_DATABASE_URL || process.env.POSTGRES_URL; // as in config.ts
if (!DATABASE_URL) {
  console.log('DATABASE_URL is not set, so no migrations were run');
  process.exit(0);
}
if (VERCEL_ENV && VERCEL_ENV !== 'production') {
  console.log('Preview build: leaving the database alone');
  process.exit(0);
}

const dir = path.join(import.meta.dirname, '../db/migrations');
const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();
try {
  // One transaction, so a failure changes nothing. Its lock is released with it, also behind a connection pooler.
  await client.query('begin');
  await client.query('select pg_advisory_xact_lock(724001)');
  await client.query(
    'create table if not exists migration (name text primary key, applied_at timestamptz default now())',
  );
  const done = new Set((await client.query('select name from migration')).rows.map((row) => row.name));
  for (const name of fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()) {
    if (done.has(name)) continue;
    await client.query(fs.readFileSync(path.join(dir, name), 'utf8'));
    await client.query('insert into migration (name) values ($1)', [name]);
    console.log('applied', name);
  }
  await client.query('commit');
} finally {
  await client.end();
}
