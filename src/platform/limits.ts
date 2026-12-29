import { db } from './db';

/** Adds `units` to a counter for the current window. False, and nothing added, if that would pass the limit. */
export async function allow(key: string, limit: number, windowSeconds: number, units = 1): Promise<boolean> {
  if (units > limit) return false;
  const { rowCount } = await db().query(
    `insert into rate_bucket (key, window_start, used)
     values ($1, to_timestamp(floor(extract(epoch from now()) / $3) * $3), $4)
     on conflict (key, window_start) do update set used = rate_bucket.used + $4
       where rate_bucket.used + $4 <= $2
     returning used`,
    [key, limit, windowSeconds, units],
  );
  return rowCount === 1;
}
