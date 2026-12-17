import { NextRequest, NextResponse } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  SECURE_AUTH_COOKIE_NAME,
  LOCKED_COOKIE_NAME,
  getCookieSecurityOptions,
  isSameOriginRequest,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const response = NextResponse.json(
    { success: true },
    {
      status: 200,
      headers: {
        'Clear-Site-Data': '"cookies", "storage"',
      },
    }
  );
  const cookieOpts = getCookieSecurityOptions(req.headers, req.url);
  response.cookies.set(AUTH_COOKIE_NAME, '', {
    ...cookieOpts,
    maxAge: 0,
  });
  if (cookieOpts.secure) {
    response.cookies.set(SECURE_AUTH_COOKIE_NAME, '', {
      ...cookieOpts,
      maxAge: 0,
    });
  }
  response.cookies.set(LOCKED_COOKIE_NAME, '1', {
    ...cookieOpts,
    maxAge: 60 * 60 * 24,
  });
  return response;
}
