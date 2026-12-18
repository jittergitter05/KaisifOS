import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import {
  deleteNeonResumeFile,
  getNeonResumeFile,
  getNeonResumeFileMeta,
  isNeonPostgresConfigured,
  saveNeonResumeFile,
} from '@/lib/neon-db.js';
import { redactSecrets } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const MAX_PDF_VAULT_BYTES = 2 * 1024 * 1024; // 2 MB cap keeps serverless Postgres snappy

function hasPdfMagicHeader(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  return buf.subarray(0, 16).toString('ascii').includes('%PDF-');
}

async function isAuthed(): Promise<boolean> {
  const cookieStore = cookies();
  return isAuthorizedRequest(
    readAuthTokenFromCookies(cookieStore),
    cookieStore.get(LOCKED_COOKIE_NAME)?.value
  );
}

export async function GET(req: NextRequest) {
  if (!(await isAuthed())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isNeonPostgresConfigured()) {
    return NextResponse.json({ exists: false, storageUnavailable: true });
  }
  if (req.nextUrl.searchParams.get('meta') === '1') {
    try {
      const meta = await getNeonResumeFileMeta();
      return NextResponse.json(meta || { exists: false });
    } catch {
      return NextResponse.json({ exists: false });
    }
  }

  try {
    const record = await getNeonResumeFile();
    if (!record) {
      return NextResponse.json({ error: 'No resume PDF uploaded to vault yet.' }, { status: 404 });
    }
    const bytes = Buffer.from(record.dataBase64, 'base64');
    const safeFilename = record.filename.replace(/[^\w.\-\s()]/g, '_') || 'resume.pdf';
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${safeFilename}"`,
        'Content-Length': String(bytes.length),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: redactSecrets((err as Error).message || 'Could not download PDF.', 180) },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }
  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`resume:file:${ip}`, 15, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }
  if (!(await isAuthed())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isNeonPostgresConfigured()) {
    return NextResponse.json(
      { error: 'Neon Postgres (DATABASE_URL) is required to store an original resume PDF.' },
      { status: 503 }
    );
  }

  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ error: 'Attach a PDF resume file.' }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_PDF_VAULT_BYTES) {
      return NextResponse.json(
        { error: 'PDF must be between 1 byte and 2 MB for fast vault storage.' },
        { status: 413 }
      );
    }
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length > MAX_PDF_VAULT_BYTES || !hasPdfMagicHeader(buf)) {
      return NextResponse.json(
        { error: 'Only valid PDF files (<= 2 MB) can be stored in the Resume PDF Vault.' },
        { status: 400 }
      );
    }

    const cleanName =
      String(file.name || 'resume.pdf').replace(/[^\w.\-\s()]/g, '').trim().slice(0, 120) ||
      'resume.pdf';
    const saved = await saveNeonResumeFile({
      filename: cleanName.toLowerCase().endsWith('.pdf') ? cleanName : `${cleanName}.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: buf.length,
      dataBase64: buf.toString('base64'),
    });
    if (!saved) {
      return NextResponse.json({ error: 'Failed to persist PDF in Neon Postgres.' }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      exists: true,
      filename: cleanName,
      sizeBytes: buf.length,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: redactSecrets((err as Error).message || 'Could not upload PDF.', 180) },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }
  if (!(await isAuthed())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isNeonPostgresConfigured()) {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  await deleteNeonResumeFile();
  return NextResponse.json({ ok: true, exists: false });
}
