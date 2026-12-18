import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import { getCandidateProfileAsync } from '@/lib/profile';
import { generateUnifiedApplyKitPack } from '@/lib/tailor-engine';
import { isNeonPostgresConfigured, updateNeonJobFields } from '@/lib/neon-db.js';
import { sanitizePlainField } from '@/lib/sheets';
import { redactSecrets } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

/**
 * Unified Apply Kit endpoint: merges Grounded ATS Resume Tailoring + Interview Screening Prep
 * into a single clean workflow powered by OpenRouter's free-only dynamic model pool.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(request.headers);
  const limit = await checkRateLimitAsync(`apply-kit:${ip}`, 30, 5 * 60 * 1000);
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

  try {
    const body = await request.json();
    const title = sanitizePlainField(body?.title, 200);
    const company = sanitizePlainField(body?.company, 160);
    if (!title || !company) {
      return NextResponse.json(
        { error: 'Job title and company are required to build an Apply Kit.' },
        { status: 400 }
      );
    }

    const profile = await getCandidateProfileAsync();
    const sharedJob = {
      title,
      company,
      location: sanitizePlainField(body?.location, 120),
      reasons: sanitizePlainField(body?.reasons, 1200),
      gap: sanitizePlainField(body?.gap, 600),
      resumeAngle: sanitizePlainField(body?.resumeAngle, 600),
      description: sanitizePlainField(body?.description, 6000),
    };

    const kit = await generateUnifiedApplyKitPack(sharedJob, profile);
    const payload = {
      success: true,
      tailored_summary: kit.tailored_summary,
      tailored_bullets: kit.tailored_bullets,
      ats_keywords_matched: kit.ats_keywords_matched,
      ats_keywords_to_prep: kit.ats_keywords_to_prep,
      cover_note_subject: kit.cover_note_subject,
      cover_note_body: kit.cover_note_body,
      screening_questions: kit.screening_questions.map((q) => ({
        question: q.question,
        star_outline: q.answer_framework,
      })),
      cold_email_subject: kit.cover_note_subject,
      cold_email_body: kit.cover_note_body,
      followup_day5: kit.followup_day5,
      followup_day10: kit.followup_day10,
      engine_used: kit.engine_used,
    };

    const jobId = sanitizePlainField(body?.id, 120);
    const canonicalKey = sanitizePlainField(body?.canonicalKey, 200);
    if ((jobId || canonicalKey) && isNeonPostgresConfigured()) {
      await updateNeonJobFields(
        { id: jobId || undefined, canonicalKey: canonicalKey || undefined },
        { applyKit: payload }
      ).catch(() => false);
    }

    return NextResponse.json(payload);
  } catch (err) {
    console.error('[api/apply-kit POST]', redactSecrets((err as Error).message));
    return NextResponse.json(
      { error: 'Failed to generate Apply Kit.' },
      { status: 500 }
    );
  }
}
