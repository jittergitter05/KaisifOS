import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import {
  CURATED_CAREER_PACKS,
  deleteCareerSourceById,
  importCuratedCareerPack,
  listCareerSources,
  saveCareerSource,
} from '@/lib/career-sources';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

async function checkAuth(): Promise<boolean> {
  const cookieStore = cookies();
  return isAuthorizedRequest(
    readAuthTokenFromCookies(cookieStore),
    cookieStore.get(LOCKED_COOKIE_NAME)?.value
  );
}

export async function GET() {
  if (!(await checkAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const sources = await listCareerSources();
    return NextResponse.json({
      sources,
      packs: CURATED_CAREER_PACKS.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        count: p.sources.length,
      })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Failed to load career sources.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }
  if (!(await checkAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`sources:write:${ip}`, 60, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();

    if (body.action === 'import_pack' && typeof body.packId === 'string') {
      const res = await importCuratedCareerPack(body.packId);
      return NextResponse.json({ success: true, ...res });
    }

    const rawUrl = String(body.career_url || body.careersUrl || '').trim();
    if (!rawUrl) {
      return NextResponse.json({ error: 'Please provide a valid career page URL.' }, { status: 400 });
    }

    const saved = await saveCareerSource({
      id: typeof body.id === 'string' ? body.id : undefined,
      company_name:
        typeof body.company_name === 'string'
          ? body.company_name
          : typeof body.companyName === 'string'
          ? body.companyName
          : undefined,
      career_url: rawUrl,
      adapter_type:
        typeof body.adapter_type === 'string'
          ? body.adapter_type
          : typeof body.adapterType === 'string'
          ? body.adapterType
          : 'auto',
      adapter_config:
        body.adapter_config && typeof body.adapter_config === 'object'
          ? body.adapter_config
          : body.adapterConfig && typeof body.adapterConfig === 'object'
          ? body.adapterConfig
          : {},
      category_tag:
        typeof body.category_tag === 'string'
          ? body.category_tag
          : typeof body.regionTag === 'string'
          ? body.regionTag
          : 'Direct Careers',
      enabled: body.enabled !== false,
      last_checked_at: typeof body.last_checked_at === 'string' ? body.last_checked_at : null,
      last_status: typeof body.last_status === 'string' ? body.last_status : 'pending',
      last_job_count: Number(body.last_job_count || 0),
      last_error: typeof body.last_error === 'string' ? body.last_error : '',
    });

    return NextResponse.json({ success: true, source: saved });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Failed to save career source.' },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }
  if (!(await checkAuth())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id') || '';
    if (!id) {
      return NextResponse.json({ error: 'Missing source id.' }, { status: 400 });
    }
    const deleted = await deleteCareerSourceById(id);
    return NextResponse.json({ success: deleted });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Failed to delete career source.' },
      { status: 500 }
    );
  }
}
