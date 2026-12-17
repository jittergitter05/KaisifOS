import { NextRequest, NextResponse } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  SECURE_AUTH_COOKIE_NAME,
  LOCKED_COOKIE_NAME,
  signToken,
  isCustomAuthConfigured,
  isLocalOpenAccessEnabled,
  hasPartialAuthConfig,
  isSameOriginRequest,
  constantTimeEqual,
  getCookieSecurityOptions,
} from '@/lib/auth';
import { getCandidateProfileAsync } from '@/lib/profile';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import { siteConfig } from '@/config/site';

export const dynamic = 'force-dynamic';

export async function GET() {
  const profile = await getCandidateProfileAsync();
  return NextResponse.json({
    customAuthConfigured: isCustomAuthConfigured(),
    localOpenAccess: isLocalOpenAccessEnabled(),
    partialAuthMisconfigured: hasPartialAuthConfig(),
    brandName: profile.system_name || siteConfig.name,
  });
}

export async function POST(req: NextRequest) {
  try {
    if (!isSameOriginRequest(req.headers)) {
      return NextResponse.json({ error: 'Cross-origin login request blocked.' }, { status: 403 });
    }

    if (hasPartialAuthConfig()) {
      return NextResponse.json(
        {
          error:
            'Authentication is misconfigured: set BOTH ADMIN_USER and ADMIN_PASS.',
        },
        { status: 503 }
      );
    }

    const customConfigured = isCustomAuthConfigured();
    const localOpenAccess = isLocalOpenAccessEnabled();
    if (!customConfigured && !localOpenAccess) {
      return NextResponse.json(
        {
          error:
            'Sign-in is locked until ADMIN_USER and ADMIN_PASS are configured (or ALLOW_DEV_OPEN_ACCESS=1 in local dev).',
        },
        { status: 503 }
      );
    }

    const ip = extractClientIp(req.headers);
    const limitResult = await checkRateLimitAsync(`auth:login:${ip}`, 15, 5 * 60 * 1000);
    if (!limitResult.allowed) {
      return NextResponse.json(
        { error: `Too many login attempts. Retry in ${limitResult.retryAfterSeconds}s.` },
        {
          status: 429,
          headers: { 'Retry-After': String(limitResult.retryAfterSeconds) },
        }
      );
    }

    const { username, password, quickAccess } = await req.json();

    const adminUser = (process.env.ADMIN_USER || '').trim();
    const adminPass = (process.env.ADMIN_PASS || '').trim();

    const userStr = typeof username === 'string' ? username.trim() : '';
    const passStr = typeof password === 'string' ? password.trim() : '';

    const isValidCredentials =
      customConfigured &&
      constantTimeEqual(userStr, adminUser) &&
      constantTimeEqual(passStr, adminPass);
    const isQuickOperatorAccess = quickAccess === true && localOpenAccess;

    if (isValidCredentials || isQuickOperatorAccess) {
      const response = NextResponse.json(
        {
          success: true,
          mode: customConfigured ? 'cloud-secured' : 'local-dev',
        },
        { status: 200 }
      );
      const token = await signToken();
      const cookieOpts = getCookieSecurityOptions(req.headers, req.url);
      const cookieName = cookieOpts.secure ? SECURE_AUTH_COOKIE_NAME : AUTH_COOKIE_NAME;
      response.cookies.set(cookieName, token, {
        ...cookieOpts,
        maxAge: 60 * 60 * 24 * 7,
      });
      response.cookies.set(LOCKED_COOKIE_NAME, '', {
        ...cookieOpts,
        maxAge: 0,
      });
      return response;
    }

    return NextResponse.json({ error: 'Invalid operator credentials' }, { status: 401 });
  } catch {
    return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
  }
}
