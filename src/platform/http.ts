import type { ErrorCode } from '../contracts';
import { errorTag, log } from './log';
import { findVisitor } from './session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

const headers = { 'cache-control': 'no-store' };
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
export const fail = (code: ErrorCode, status: number, message?: string) =>
  json({ type: 'error', code, retryable: false, message }, status);
export const notFound = () => fail('internal', 404, 'Not found');

/** Refuses requests that another website makes with this person's cookie. */
export function sameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';
  const origin = request.headers.get('origin');
  return !origin || new URL(origin).host === request.headers.get('host');
}

/** Wraps a route that needs a visitor. Unexpected errors are logged by type and never shown. */
export function withVisitor<P>(
  handle: (request: Request, visitorId: string, params: P) => Promise<Response>,
) {
  return async (request: Request, context: { params: Promise<P> }): Promise<Response> => {
    try {
      if (request.method !== 'GET' && !sameOrigin(request)) return fail('internal', 403);
      const visitorId = await findVisitor(request);
      return visitorId ? await handle(request, visitorId, await context.params) : notFound();
    } catch (error) {
      log('route_error', { path: new URL(request.url).pathname.split('/')[2], error: errorTag(error) });
      return fail('internal', 500);
    }
  };
}
