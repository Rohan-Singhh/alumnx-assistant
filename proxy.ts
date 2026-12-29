import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, COOKIE_DAYS, newSession, sessionHash } from './src/platform/session';

/** Pages, and only pages, hand out the visitor cookie. */
export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  if (!sessionHash(request.cookies.get(COOKIE)?.value)) {
    response.cookies.set(COOKIE, newSession(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' && request.nextUrl.hostname !== 'localhost',
      path: '/',
      maxAge: COOKIE_DAYS * 86_400,
    });
    response.headers.set('cache-control', 'private, no-store');
  }
  return response;
}
export const config = { matcher: ['/', '/dashboard'] };
