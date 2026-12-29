import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';
import { config } from './config';

pg.types.setTypeParser(20, Number); // bigint. Our largest values are far below 2^53.

const store = globalThis as { pool?: pg.Pool };
export function db(): pg.Pool {
  if (!store.pool) {
    store.pool = new pg.Pool({ connectionString: config.databaseUrl, max: 8, idleTimeoutMillis: 5000 });
    store.pool.on('error', () => {}); // An idle connection dropped. The next query opens a new one.
    attachDatabasePool(store.pool);
  }
  return store.pool;
}

export async function transaction<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query('begin');
    const result = await run(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
