import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedRequest, LOCKED_COOKIE_NAME, readAuthTokenFromCookies } from '@/lib/auth';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!pathname.startsWith('/admin')) {
    return NextResponse.next();
  }

  const authCookie = readAuthTokenFromCookies(request.cookies);
  const lockedCookie = request.cookies.get(LOCKED_COOKIE_NAME)?.value;

  const authorized = await isAuthorizedRequest(authCookie, lockedCookie);

  if (!authorized) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/admin/:path*'],
};
