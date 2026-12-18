import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { probeCareerSourceUrl } from '@/lib/career-sources';
import { isNeonPostgresConfigured, updateNeonCareerSourceHealth } from '@/lib/neon-db.js';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    readAuthTokenFromCookies(cookieStore),
    cookieStore.get(LOCKED_COOKIE_NAME)?.value
  );
  if (!isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`sources:probe:${ip}`, 30, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Probe rate limit reached. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const rawUrl = String(body.career_url || body.careersUrl || body.url || '').trim();
    if (!rawUrl) {
      return NextResponse.json({ error: 'Please enter a company website or career page URL.' }, { status: 400 });
    }
    const companyHint =
      typeof body.company_name === 'string'
        ? body.company_name
        : typeof body.companyName === 'string'
        ? body.companyName
        : undefined;
    const probe = await probeCareerSourceUrl(rawUrl, companyHint);

    const targetSourceId =
      typeof body.sourceId === 'string'
        ? body.sourceId.trim()
        : typeof body.id === 'string'
        ? body.id.trim()
        : '';
    if (targetSourceId && isNeonPostgresConfigured()) {
      await updateNeonCareerSourceHealth(targetSourceId, {
        status: probe.ok ? (probe.jobs_found > 0 ? 'ok' : 'empty') : 'error',
        jobCount: probe.jobs_found,
        error: probe.error || '',
        adapterType: probe.adapter_type,
        adapterConfig: probe.adapter_config,
      });
    }

    return NextResponse.json(probe);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: (err as Error).message || 'Career page probe failed.' },
      { status: 400 }
    );
  }
}
