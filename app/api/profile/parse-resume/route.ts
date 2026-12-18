import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { getCandidateProfileAsync } from '@/lib/profile';
import { parseResumeInput, ResumeInputError } from '@/lib/resume-parser';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import { redactSecrets } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB limit

function hasPdfMagicHeader(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  // Allow a small leading BOM/whitespace prefix in rare generators, within first 16 bytes
  const head = buffer.subarray(0, Math.min(16, buffer.length)).toString('ascii');
  return head.includes('%PDF-');
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`profile:parse-resume:${ip}`, 15, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  const cookieStore = cookies();
  const authCookie = readAuthTokenFromCookies(cookieStore);
  const lockedCookie = cookieStore.get(LOCKED_COOKIE_NAME)?.value;
  if (!(await isAuthorizedRequest(authCookie, lockedCookie))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    const currentProfile = await getCandidateProfileAsync();

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return NextResponse.json({ error: 'No PDF or text file provided in form data.' }, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'Uploaded file exceeds the 10 MB size limit.' }, { status: 413 });
      }
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'Uploaded file exceeds the 10 MB size limit.' }, { status: 413 });
      }

      const lowerName = (file.name || '').toLowerCase();
      const claimsPdf = lowerName.endsWith('.pdf') || file.type === 'application/pdf';
      const actualPdf = hasPdfMagicHeader(buffer);

      if (claimsPdf && !actualPdf) {
        return NextResponse.json(
          {
            error:
              'This file does not appear to be a valid PDF. Export your resume as a standard text-selectable PDF or paste your resume text.',
          },
          { status: 400 }
        );
      }

      if (!actualPdf && buffer.includes(0)) {
        return NextResponse.json(
          {
            error:
              'Binary files like images or Word documents cannot be read directly. Upload a text-selectable PDF, a .txt file, or paste your resume text.',
          },
          { status: 400 }
        );
      }

      const result = await parseResumeInput({
        sourceChannel: 'pdf_upload',
        pdfBuffer: actualPdf ? buffer : undefined,
        rawText: actualPdf ? undefined : buffer.toString('utf8').slice(0, 100000),
        currentProfile,
      });
      return NextResponse.json(result);
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const mode = body.mode as 'pdf_upload' | 'google_drive' | 'raw_text' | undefined;

    const rawDriveUrl = String(body.driveUrl || body.resumeUrl || '').trim();
    if (mode === 'google_drive' || rawDriveUrl) {
      if (!rawDriveUrl) {
        return NextResponse.json({ error: 'Please provide a valid Google Drive or Google Docs share URL.' }, { status: 400 });
      }
      const result = await parseResumeInput({
        sourceChannel: 'google_drive',
        driveUrl: rawDriveUrl,
        currentProfile,
      });
      return NextResponse.json(result);
    }

    if (mode === 'pdf_upload' && body.pdfBase64) {
      const base64Clean = String(body.pdfBase64).replace(/^data:application\/pdf;base64,/, '').trim();
      if (base64Clean.length > Math.ceil(MAX_UPLOAD_BYTES * 1.37)) {
        return NextResponse.json({ error: 'PDF payload exceeds the 10 MB size limit.' }, { status: 413 });
      }
      const pdfBuffer = Buffer.from(base64Clean, 'base64');
      if (pdfBuffer.length > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'Decoded PDF payload exceeds the 10 MB size limit.' }, { status: 413 });
      }
      if (!hasPdfMagicHeader(pdfBuffer)) {
        return NextResponse.json(
          {
            error:
              'This upload does not contain a valid PDF header. Export your resume as a standard PDF or paste your resume text.',
          },
          { status: 400 }
        );
      }
      const result = await parseResumeInput({
        sourceChannel: 'pdf_upload',
        pdfBuffer,
        rawText:
          typeof body.extractedClientText === 'string' && body.extractedClientText.trim().length > 0
            ? body.extractedClientText.slice(0, 100000)
            : undefined,
        currentProfile,
      });
      return NextResponse.json(result);
    }

    const rawText = String(body.rawText || body.text || '').trim();
    if (!rawText || rawText.length < 40) {
      return NextResponse.json(
        { error: 'Resume text is too short. Paste your full resume text, upload a PDF, or provide a Google Drive link.' },
        { status: 400 }
      );
    }

    const result = await parseResumeInput({
      sourceChannel: 'raw_text',
      rawText: rawText.slice(0, 100000),
      currentProfile,
    });

    return NextResponse.json(result);
  } catch (err) {
    const safeMsg = redactSecrets((err as Error)?.message || 'Failed to parse resume parameters.', 240);
    if (err instanceof ResumeInputError) {
      return NextResponse.json({ error: safeMsg }, { status: err.statusCode });
    }
    console.error('[Resume Parser API] Error:', safeMsg);
    return NextResponse.json(
      { error: safeMsg },
      { status: 500 }
    );
  }
}
