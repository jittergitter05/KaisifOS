import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import {
  migrateCloudSheetsToNeon,
  parseHistoryCsvRows,
  importJobHistoryRecordsToNeon,
  HistoryImportRecord,
} from '@/lib/sheets';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

const MAX_CSV_CHARS = 3 * 1024 * 1024; // 3 MB text cap

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`migrate:history:${ip}`, 10, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    readAuthTokenFromCookies(cookieStore),
    cookieStore.get(LOCKED_COOKIE_NAME)?.value
  );
  if (!isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      body = (await req.json()) || {};
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }
  }

  const mode = String(body.mode || 'sheets').toLowerCase();

  if (mode === 'csv') {
    const csvText = typeof body.csvText === 'string' ? body.csvText : '';
    if (!csvText.trim()) {
      return NextResponse.json({ ok: false, error: 'Uploaded CSV file is empty.' }, { status: 400 });
    }
    if (csvText.length > MAX_CSV_CHARS) {
      return NextResponse.json({ ok: false, error: 'CSV file exceeds the 3 MB import limit.' }, { status: 413 });
    }
    const parsedRows = parseHistoryCsvRows(csvText);
    const result = await importJobHistoryRecordsToNeon(parsedRows, 'CSV History Import');
    if (!result.ok) {
      return NextResponse.json(result, { status: 400 });
    }
    return NextResponse.json(result);
  }

  if (mode === 'json') {
    const rawJobs = Array.isArray(body.jobs) ? (body.jobs as HistoryImportRecord[]) : [];
    if (rawJobs.length === 0) {
      return NextResponse.json({ ok: false, error: 'JSON import must include a non-empty jobs array.' }, { status: 400 });
    }
    const result = await importJobHistoryRecordsToNeon(rawJobs, 'JSON History Import');
    if (!result.ok) {
      return NextResponse.json(result, { status: 400 });
    }
    return NextResponse.json(result);
  }

  const result = await migrateCloudSheetsToNeon();
  if (!result.ok) {
    return NextResponse.json(result, { status: 400 });
  }
  return NextResponse.json(result);
}
