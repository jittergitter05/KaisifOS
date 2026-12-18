import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import crypto from 'crypto';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { getCandidateProfileAsync, saveCandidateProfileAsync, sanitizeProofMetrics } from '@/lib/profile';
import {
  getNeonPipelineJobs,
  isNeonPostgresConfigured,
  readRuntimeJsonFile,
  type StoredJobRecord,
} from '@/lib/sheets';
import {
  deterministicParseResumeText,
  extractTextFromPdfBufferAsync,
  extractUriLinksFromPdfBuffer,
  fetchGoogleDriveResume,
  isReadableResumeText,
  normalizeExtractedResumeText,
  ResumeInputError,
} from '@/lib/resume-parser';
import {
  analyzeResumeIntelligence,
  compareResumeAudits,
} from '@/lib/resume-intelligence';
import {
  deleteSavedResumeVersion,
  listSavedResumes,
  saveResumeVersion,
  type SavedResumeVersion,
} from '@/lib/resume-store';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import { redactSecrets } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function hasPdfMagicHeader(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  const head = buffer.subarray(0, Math.min(16, buffer.length)).toString('ascii');
  return head.includes('%PDF-');
}

function cleanLabel(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.replace(/[<>\u0000-\u001F]/g, '').trim().slice(0, 90) : '';
  return s || fallback;
}

async function isAuthenticated(): Promise<boolean> {
  const cookieStore = cookies();
  const authCookie = readAuthTokenFromCookies(cookieStore);
  const lockedCookie = cookieStore.get(LOCKED_COOKIE_NAME)?.value;
  return isAuthorizedRequest(authCookie, lockedCookie);
}

async function loadTrackedJobsFast(): Promise<StoredJobRecord[]> {
  if (isNeonPostgresConfigured()) {
    try {
      const neonJobs = await getNeonPipelineJobs({ includeRetryPending: true });
      if (Array.isArray(neonJobs)) {
        return neonJobs.slice(0, 150) as unknown as StoredJobRecord[];
      }
    } catch {
      // Fall through cleanly to local fallback
    }
  }
  const local = readRuntimeJsonFile<StoredJobRecord[]>('jobs-store.json', []);
  return Array.isArray(local) ? local.slice(0, 150) : [];
}

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const [resumes, richRecords] = await Promise.all([
      listSavedResumes(),
      loadTrackedJobsFast(),
    ]);

    const activeJobs = richRecords.filter((j) => j.status !== 'REJECTED');
    const uniqueCompanies = new Set(
      activeJobs.map((j) => (j.company || '').trim().toLowerCase()).filter(Boolean)
    );

    return NextResponse.json({
      ok: true,
      resumes,
      trackedJobsCount: activeJobs.length,
      trackedCompaniesCount: uniqueCompanies.size,
    });
  } catch (err) {
    const safeMsg = redactSecrets((err as Error)?.message || 'Failed to load Resume Studio data.', 220);
    return NextResponse.json({ error: safeMsg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const routeStart = Date.now();
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`resume:studio:${ip}`, 20, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const contentType = req.headers.get('content-type') || '';

    // 1. Handle JSON control actions (compare / reaudit) or JSON resume inputs (driveUrl / rawText)
    let sourceChannel: 'pdf_upload' | 'google_drive' | 'raw_text' = 'raw_text';
    let rawText = '';
    let embeddedLinks: string[] = [];
    let label = '';
    let compareWithId = '';
    let saveVersion = true;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return NextResponse.json({ error: 'Please attach a PDF or .txt resume file.' }, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'Uploaded file exceeds the 10 MB size limit.' }, { status: 413 });
      }
      const buffer = Buffer.from(await file.arrayBuffer());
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
              'This file does not appear to be a valid PDF. Export a text-selectable PDF or paste your resume text.',
          },
          { status: 400 }
        );
      }

      if (!actualPdf && buffer.includes(0)) {
        return NextResponse.json(
          {
            error:
              'Binary files like images or Word documents cannot be parsed directly. Upload a text-selectable PDF, a .txt file, or paste your resume text.',
          },
          { status: 400 }
        );
      }

      sourceChannel = 'pdf_upload';
      if (actualPdf) {
        try {
          embeddedLinks = extractUriLinksFromPdfBuffer(buffer);
        } catch {
          embeddedLinks = [];
        }
      }
      const extractedRaw = actualPdf
        ? await extractTextFromPdfBufferAsync(buffer)
        : buffer.toString('utf8').slice(0, 100000);
      rawText = normalizeExtractedResumeText(extractedRaw);

      const defaultFileLabel = (file.name || 'Uploaded Resume')
        .replace(/\.(pdf|txt)$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      label = cleanLabel(formData.get('label'), defaultFileLabel || 'Uploaded Resume');
      compareWithId = cleanLabel(formData.get('compareWithId'), '');
      saveVersion = String(formData.get('saveVersion') ?? 'true') !== 'false';
    } else {
      let body: Record<string, unknown>;
      try {
        body = await req.json();
      } catch {
        return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
      }

      const action = typeof body.action === 'string' ? body.action.trim() : '';

      // Compare two saved resumes A vs B
      if (action === 'compare') {
        const idA = cleanLabel(body.idA, '');
        const idB = cleanLabel(body.idB, '');
        if (!idA || !idB) {
          return NextResponse.json(
            { error: 'Provide both idA and idB to compare two resume versions.' },
            { status: 400 }
          );
        }
        const saved = await listSavedResumes();
        const resA = saved.find((r) => r.id === idA);
        const resB = saved.find((r) => r.id === idB);
        if (!resA || !resB) {
          return NextResponse.json(
            { error: 'One or both selected resume versions could not be found.' },
            { status: 404 }
          );
        }
        const comparison = compareResumeAudits(resA.label, resA.audit, resB.label, resB.audit);
        return NextResponse.json({ ok: true, comparison });
      }

      // Re-audit an existing saved resume against the latest tracked jobs & companies
      if (action === 'reaudit') {
        const id = cleanLabel(body.id, '');
        if (!id) {
          return NextResponse.json({ error: 'Provide a resume id to re-audit.' }, { status: 400 });
        }
        const [saved, trackedJobs, currentProfile] = await Promise.all([
          listSavedResumes(),
          loadTrackedJobsFast(),
          getCandidateProfileAsync(),
        ]);
        const existing = saved.find((r) => r.id === id);
        if (!existing) {
          return NextResponse.json({ error: 'Saved resume version not found.' }, { status: 404 });
        }
        const cleanedRawText = normalizeExtractedResumeText(existing.rawText || '');
        const existingLinks = existing.parsed?.portfolio ? [existing.parsed.portfolio] : [];
        const reparsed = deterministicParseResumeText(
          cleanedRawText,
          currentProfile,
          existingLinks
        );
        const freshAudit = await analyzeResumeIntelligence({
          rawText: cleanedRawText,
          parsed: reparsed.parsed,
          trackedJobs,
          totalBudgetMs: Math.max(2500, 7200 - (Date.now() - routeStart)),
        });
        const updatedRecord: SavedResumeVersion = {
          ...existing,
          rawText: cleanedRawText.slice(0, 60000),
          parsed: reparsed.parsed,
          audit: freshAudit,
          overallScore: freshAudit.overallScore,
          updatedAt: new Date().toISOString(),
        };
        const persisted = await saveResumeVersion(updatedRecord);
        return NextResponse.json({
          ok: true,
          resume: updatedRecord,
          storage: persisted.storage,
        });
      }

      // Standard analysis via Google Drive link or Pasted Text
      compareWithId = cleanLabel(body.compareWithId, '');
      saveVersion = body.saveVersion !== false;

      if (body.mode === 'google_drive' || (typeof body.driveUrl === 'string' && body.driveUrl.trim())) {
        const driveUrl = String(body.driveUrl || '').trim();
        if (!driveUrl) {
          return NextResponse.json(
            { error: 'Please provide a valid Google Drive or Google Docs share link.' },
            { status: 400 }
          );
        }
        sourceChannel = 'google_drive';
        try {
          const drivePayload = await fetchGoogleDriveResume(driveUrl);
          if (drivePayload.buffer) {
            try {
              embeddedLinks = extractUriLinksFromPdfBuffer(drivePayload.buffer);
            } catch {
              embeddedLinks = [];
            }
            rawText = await extractTextFromPdfBufferAsync(drivePayload.buffer);
          } else {
            rawText = drivePayload.text || '';
          }
          if (Array.isArray(drivePayload.links) && drivePayload.links.length > 0) {
            embeddedLinks = Array.from(new Set([...embeddedLinks, ...drivePayload.links]));
          }
        } catch (driveErr) {
          throw new ResumeInputError((driveErr as Error).message, 400);
        }
        label = cleanLabel(body.label, 'Google Drive Resume');
      } else {
        sourceChannel = 'raw_text';
        rawText = String(body.rawText || body.text || '').trim().slice(0, 100000);
        label = cleanLabel(body.label, `Resume Draft ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
      }
    }

    if (!isReadableResumeText(rawText)) {
      return NextResponse.json(
        {
          error:
            sourceChannel === 'pdf_upload'
              ? 'Could not extract selectable text from this PDF (it may be a scanned image, password-protected, or use custom glyph encoding). Please copy-paste your resume text instead.'
              : 'Resume text is too short or unreadable. Paste your full resume text (at least 40 readable characters) or upload a text-selectable PDF.',
        },
        { status: 422 }
      );
    }

    const [currentProfile, trackedJobs, existingResumes] = await Promise.all([
      getCandidateProfileAsync(),
      loadTrackedJobsFast(),
      listSavedResumes(),
    ]);

    // Extract structured profile fields deterministically (<5ms) and dedicate the full fast OpenRouter budget
    // to a single high-signal recruiter audit (eliminating concurrent free-tier 429s and Vercel 504 timeouts).
    const baseline = deterministicParseResumeText(rawText, currentProfile, embeddedLinks);
    const audit = await analyzeResumeIntelligence({
      rawText,
      parsed: baseline.parsed,
      trackedJobs,
      totalBudgetMs: Math.max(2500, 7200 - (Date.now() - routeStart)),
    });

    const now = new Date().toISOString();
    const record: SavedResumeVersion = {
      id: `res_${crypto.randomBytes(6).toString('hex')}`,
      label,
      sourceChannel,
      rawText: rawText.slice(0, 60000),
      parsed: baseline.parsed,
      audit,
      overallScore: audit.overallScore,
      createdAt: now,
      updatedAt: now,
    };

    let storage: 'neon-postgres' | 'local-disk' | 'none' = 'none';
    if (saveVersion) {
      const persisted = await saveResumeVersion(record);
      storage = persisted.storage;
    }

    let comparison = null;
    if (compareWithId) {
      const baselineVer = existingResumes.find((r) => r.id === compareWithId);
      if (baselineVer) {
        comparison = compareResumeAudits(baselineVer.label, baselineVer.audit, record.label, record.audit);
      }
    }

    return NextResponse.json({
      ok: true,
      resume: record,
      diagnostics: {
        source_channel: sourceChannel,
        engine_used: audit.engineUsed,
        char_count: rawText.length,
        sections_detected: baseline.sections,
        confidence_score: baseline.confidence,
        extracted_text_preview: rawText.slice(0, 500),
        warnings: [],
      },
      comparison,
      storage,
    });
  } catch (err) {
    const safeMsg = redactSecrets((err as Error)?.message || 'Resume audit failed.', 240);
    if (err instanceof ResumeInputError) {
      return NextResponse.json({ error: safeMsg }, { status: err.statusCode });
    }
    console.error('[Resume Studio API] Error:', safeMsg);
    return NextResponse.json({ error: safeMsg }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`resume:studio:delete:${ip}`, 30, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = cleanLabel(req.nextUrl.searchParams.get('id'), '');
  if (!id) {
    return NextResponse.json({ error: 'Missing resume id.' }, { status: 400 });
  }

  try {
    const deleted = await deleteSavedResumeVersion(id);
    return NextResponse.json({ ok: deleted, id });
  } catch (err) {
    const safeMsg = redactSecrets((err as Error)?.message || 'Failed to delete resume version.', 200);
    return NextResponse.json({ error: safeMsg }, { status: 500 });
  }
}
