import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { isAuthorizedRequest, isSameOriginRequest } from '@/lib/auth';
import { probeCareerSourceUrl } from '@/lib/career-sources';
import { isNeonPostgresConfigured, updateNeonCareerSourceHealth } from '@/lib/neon-db.js';
import { checkRateLimit, extractClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    cookieStore.get('kaisifos_auth')?.value,
    cookieStore.get('kaisifos_locked')?.value
  );
  if (!isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ip = extractClientIp(req.headers);
  const limit = checkRateLimit(`sources:probe:${ip}`, 30, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Probe rate limit reached. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();
    const rawUrl = String(body.career_url || body.url || '').trim();
    if (!rawUrl) {
      return NextResponse.json({ error: 'Please enter a company website or career page URL.' }, { status: 400 });
    }
    const companyHint = typeof body.company_name === 'string' ? body.company_name : undefined;
    const probe = await probeCareerSourceUrl(rawUrl, companyHint);

    if (typeof body.sourceId === 'string' && body.sourceId.trim() && isNeonPostgresConfigured()) {
      await updateNeonCareerSourceHealth(body.sourceId.trim(), {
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
