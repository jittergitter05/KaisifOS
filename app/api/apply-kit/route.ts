import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { isAuthorizedRequest, isSameOriginRequest } from '@/lib/auth';
import { checkRateLimit, extractClientIp } from '@/lib/rate-limit';
import { getCandidateProfileAsync } from '@/lib/profile';
import { generateGroundedTailorPack } from '@/lib/tailor-engine';
import { generateRolePrepPack } from '@/lib/prep-engine';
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
  const limit = checkRateLimit(`apply-kit:${ip}`, 30, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    cookieStore.get('kaisifos_auth')?.value,
    cookieStore.get('kaisifos_locked')?.value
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

    const [tailor, prep] = await Promise.all([
      generateGroundedTailorPack(sharedJob, profile),
      generateRolePrepPack(sharedJob, profile),
    ]);

    return NextResponse.json({
      success: true,
      tailored_summary: tailor.tailored_summary,
      tailored_bullets: (tailor.tailored_bullets || []).map((b) => ({
        bullet: b.bullet,
        grounded_metric: b.grounded_proof,
        jd_keyword: b.jd_alignment,
      })),
      ats_keywords_matched: tailor.ats_keywords_matched || [],
      ats_keywords_to_prep: tailor.ats_keywords_to_prep || [],
      cover_note_subject: tailor.cover_note_subject,
      cover_note_body: tailor.cover_note_body,
      screening_questions: (prep.screening_questions || []).map((q) => ({
        question: q.question,
        star_outline: q.answer_framework,
      })),
      cold_email_subject: tailor.cover_note_subject,
      cold_email_body: tailor.cover_note_body,
      followup_day5: prep.follow_up_sequence?.day_3_nudge || tailor.followup_bump_1,
      followup_day10: prep.follow_up_sequence?.day_7_value_add || tailor.followup_bump_2,
      engine_used: tailor.engine_used || prep.engine_used,
    });
  } catch (err) {
    console.error('[api/apply-kit POST]', redactSecrets((err as Error).message));
    return NextResponse.json(
      { error: 'Failed to generate Apply Kit.' },
      { status: 500 }
    );
  }
}
