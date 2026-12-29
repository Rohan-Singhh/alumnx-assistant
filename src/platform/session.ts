import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { config } from './config';
import { db } from './db';

export const COOKIE = 'assistant_visitor';
export const COOKIE_DAYS = 90;

const sign = (value: string) => createHmac('sha256', config.sessionSecret).update(value).digest('base64url');

/** A new signed session value. Only the page response sets it, so two first requests cannot create two visitors. */
export function newSession(): string {
  const id = randomUUID();
  return `${id}.${sign(id)}`;
}

/** A keyed hash of a valid session, or null. The database never stores the cookie itself. */
export function sessionHash(cookie: string | undefined): string | null {
  const [id, mac] = (cookie ?? '').split('.');
  if (!id || !mac) return null;
  const expected = Buffer.from(sign(id));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return sign(`visitor:${id}`);
}

export const hashIp = (ip: string) => sign(`ip:${ip}`).slice(0, 24);

function readCookie(request: Request): string | undefined {
  const pair = (request.headers.get('cookie') ?? '')
    .split(/;\s*/)
    .find((part) => part.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

/** The visitor for this request, created on their first message. */
export async function ensureVisitor(request: Request): Promise<string | null> {
  const hash = sessionHash(readCookie(request));
  if (!hash) return null;
  const { rows } = await db().query(
    'insert into visitor (session_hash) values ($1) on conflict (session_hash) do update set last_seen_at = now() returning id',
    [hash],
  );
  return rows[0].id;
}
/** The visitor for this request, if they have sent anything yet. */
export async function findVisitor(request: Request): Promise<string | null> {
  const hash = sessionHash(readCookie(request));
  if (!hash) return null;
  const { rows } = await db().query('select id from visitor where session_hash = $1', [hash]);
  return rows[0]?.id ?? null;
}
