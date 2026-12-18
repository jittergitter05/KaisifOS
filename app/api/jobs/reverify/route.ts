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
import { computeMetricsVersionHash } from '@/lib/neon-db.js';
import { evaluateJobWithFreeChain } from '@/lib/llm';
import { extractJsonLdJobPostings, extractSingleJobFromUrl, safePublicFetch } from '@/lib/career-scraper';
import { decodeAndStripHtml } from '@/lib/eligibility';
import {
  isNeonPostgresConfigured,
  updateNeonJobFields,
  updateLocalJobRow,
  sanitizePlainField,
} from '@/lib/sheets';
import { redactSecrets, sanitizeHttpUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

const AUTH_WALL_PATTERN =
  /\b(sign in to view|join linkedin|log in to continue|login required|access denied|enable javascript and cookies|cloudflare attention required|captcha)\b/i;

export async function POST(req: NextRequest) {
  const routeStart = Date.now();
  if (!isSameOriginRequest(req.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(req.headers);
  const limit = await checkRateLimitAsync(`jobs:reverify:${ip}`, 30, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many re-verify requests. Retry in ${limit.retryAfterSeconds}s.` },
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
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 120) : undefined;
    const canonicalKey =
      typeof body.canonicalKey === 'string' && body.canonicalKey.trim()
        ? body.canonicalKey.trim().slice(0, 180)
        : undefined;
    const rowId =
      body.rowId !== undefined && Number.isInteger(Number(body.rowId)) && Number(body.rowId) >= 2
        ? Number(body.rowId)
        : undefined;

    const title = sanitizePlainField(String(body.title || 'Open Role'), 200);
    const company = sanitizePlainField(String(body.company || 'Company'), 160);
    let location = sanitizePlainField(String(body.location || ''), 160);
    let salary = sanitizePlainField(String(body.salary || ''), 120);
    const rawUrl = sanitizeHttpUrl(String(body.url || ''), 600);
    const existingDescription = sanitizePlainField(String(body.existingDescription || ''), 12000);
    const manualDescription = sanitizePlainField(String(body.manualDescription || ''), 15000);

    let resolvedDescription = manualDescription.length >= 60 ? manualDescription : existingDescription;
    let fetchedFromUrl = false;
    let fetchWarning: string | undefined;
    let detectedPostedAt: string | null = null;
    let detectedValidThrough: string | null = null;
    let listingRemovedHttp = false;

    if (manualDescription.length < 60) {
      if (rawUrl) {
        let extractedViaAts = false;
        try {
          const single = await extractSingleJobFromUrl(rawUrl);
          if (single?.closed) {
            listingRemovedHttp = true;
            resolvedDescription = `${resolvedDescription}\nThis job posting is no longer available (${single.error || `HTTP ${single.status}`}).`.trim();
            fetchWarning = single.error || `Official posting URL returned HTTP ${single.status} — this listing is closed or removed.`;
            extractedViaAts = true;
          } else if (single?.ok && single.job && String(single.job.description || '').length >= 120) {
            const j = single.job;
            resolvedDescription = String(j.description).slice(0, 14000);
            if (j.location && j.location.trim().length >= 2) {
              location = j.location;
            }
            if (
              j.salary &&
              j.salary !== 'Direct Career Page' &&
              (!salary || /^(not listed|not disclosed|direct|alert feed)/i.test(salary))
            ) {
              salary = j.salary;
            }
            fetchedFromUrl = true;
            extractedViaAts = true;
          }
        } catch {
          // Fall through cleanly to direct safe fetch below
        }

        if (!extractedViaAts) {
          const fetched = await safePublicFetch(rawUrl, {
            headers: {
              'User-Agent': 'KaisifOS-JobVerifier/1.0 (+https://github.com)',
              Accept: 'text/html,application/xhtml+xml,application/json',
            },
            timeoutMs: 3500,
            maxRedirects: 3,
          });

          if (fetched.status === 404 || fetched.status === 410) {
            listingRemovedHttp = true;
            resolvedDescription = `${resolvedDescription}\nThis job posting is no longer available (HTTP ${fetched.status} — position has been filled or closed).`.trim();
            fetchWarning = `Official posting URL returned HTTP ${fetched.status} — this listing appears to be closed or removed.`;
          } else if (fetched.ok && fetched.text) {
            const ldJobs = extractJsonLdJobPostings(fetched.text, fetched.finalUrl);
            if (ldJobs.length > 0 && ldJobs[0].description.length >= 120) {
              const j = ldJobs[0];
              resolvedDescription = j.description.slice(0, 14000);
              if (j.postedAt) detectedPostedAt = j.postedAt;
              if (j.validThrough) detectedValidThrough = j.validThrough;
              if (j.location && (!location || /^(not specified|remote|flexible|direct)/i.test(location))) {
                location = j.location;
              }
              if (
                j.salary &&
                j.salary !== 'Direct Career Page' &&
                (!salary || /^(not listed|not disclosed|direct|alert feed)/i.test(salary))
              ) {
                salary = j.salary;
              }
              fetchedFromUrl = true;
            } else {
              const mainMatch = fetched.text.match(/<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i);
              const cleaned = decodeAndStripHtml(mainMatch ? mainMatch[1] : fetched.text).slice(0, 14000);
              const looksBlocked = cleaned.length < 900 && AUTH_WALL_PATTERN.test(cleaned);
              if (cleaned.length >= 160 && !looksBlocked) {
                resolvedDescription = cleaned;
                fetchedFromUrl = true;
              } else {
                fetchWarning =
                  'This job page requires sign-in or blocks automated reading. Click "Paste JD" and paste the description text to verify all clauses.';
              }
            }
          } else {
            fetchWarning =
              fetched.error ||
              'Could not fetch that job URL directly. Click "Paste JD" to paste the description text and verify.';
          }
        }
      } else if (resolvedDescription.length < 60) {
        fetchWarning =
          'No job URL or JD text stored on this record yet. Click "Paste JD" to paste the description and verify clauses.';
      }
    }

    const usedManualJd = manualDescription.length >= 60;
    if (!usedManualJd && !fetchedFromUrl && !listingRemovedHttp && resolvedDescription.length < 60) {
      return NextResponse.json({
        ok: true,
        persisted: false,
        fetchedFromUrl: false,
        usedManualJd: false,
        fetchWarning:
          fetchWarning ||
          'No readable job description was available from that link. Click "Paste JD" to paste the description and verify all clauses.',
        updatedJob: null,
      });
    }

    const profile = await getCandidateProfileAsync();
    const evaluation = await evaluateJobWithFreeChain(
      {
        title,
        company,
        location: location || 'Not specified',
        salary: salary || 'Not listed',
        description: resolvedDescription,
        postedAt: detectedPostedAt,
        validThrough: detectedValidThrough,
      },
      profile,
      { totalBudgetMs: Math.max(2500, 7400 - (Date.now() - routeStart)) }
    );

    const verifiedLocation =
      evaluation.jd_clauses?.verifiedLocation && evaluation.jd_clauses.verifiedLocation !== 'Unspecified'
        ? evaluation.jd_clauses.verifiedLocation
        : location;
    const verifiedSalary =
      evaluation.jd_clauses?.verifiedSalary &&
      evaluation.jd_clauses.verifiedSalary !== 'Not disclosed in JD'
        ? evaluation.jd_clauses.verifiedSalary
        : salary;

    const descriptionSnippet = sanitizePlainField(resolvedDescription, 4000);
    const reasonsStr = sanitizePlainField((evaluation.match_reasons || []).join(' | '), 1000);
    const gapStr = sanitizePlainField(evaluation.gap || '', 500);
    const resumeAngleStr = sanitizePlainField(evaluation.resume_angle || '', 500);
    const dmStr = sanitizePlainField(evaluation.dm_draft || '', 1500);
    const emailDraftStr = sanitizePlainField(
      evaluation.cold_email_body
        ? `Subject: ${evaluation.cold_email_subject}\n\n${evaluation.cold_email_body}`
        : '',
      2000
    );
    const isOfflineFallback = /offline|deterministic|rubric/i.test(evaluation.engine_used || '');

    const metricsVersion = computeMetricsVersionHash(profile.key_metrics);
    const patch = {
      location: verifiedLocation,
      salary: verifiedSalary,
      descriptionSnippet,
      score: listingRemovedHttp ? 0 : evaluation.score,
      reasons: listingRemovedHttp
        ? (fetchWarning || 'Listing closed / removed (HTTP 404/410).')
        : reasonsStr,
      gap: gapStr,
      resumeAngle: resumeAngleStr,
      dm: dmStr,
      emailDraft: emailDraftStr || undefined,
      subscores: evaluation.subscores as unknown as Record<string, unknown>,
      jdClauses: evaluation.jd_clauses,
      evaluationStatus: listingRemovedHttp
        ? ('REJECTED_GATE' as const)
        : isOfflineFallback
        ? ('DETERMINISTIC_ONLY' as const)
        : ('LLM_SCORED' as const),
      needsLlmRetry: listingRemovedHttp ? false : isOfflineFallback,
      ...(listingRemovedHttp ? { status: 'REJECTED' } : {}),
      applyKit: null,
      metricsVersion,
    };

    let persisted = false;
    if ((id || canonicalKey) && isNeonPostgresConfigured()) {
      persisted = await updateNeonJobFields({ id, canonicalKey }, patch);
    }
    if (id || canonicalKey || rowId) {
      const localOk = updateLocalJobRow({ id, canonicalKey, rowId }, patch);
      persisted = persisted || localOk;
    }

    return NextResponse.json({
      ok: true,
      persisted,
      fetchedFromUrl,
      listingClosed: listingRemovedHttp,
      usedManualJd: manualDescription.length >= 60,
      fetchWarning,
      engineUsed: evaluation.engine_used,
      updatedJob: {
        location: verifiedLocation,
        salary: verifiedSalary,
        descriptionSnippet,
        score: patch.score,
        reasons: patch.reasons,
        gap: gapStr,
        resumeAngle: resumeAngleStr,
        dm: dmStr,
        emailDraft: emailDraftStr || undefined,
        subscores: evaluation.subscores,
        jdClauses: evaluation.jd_clauses,
        evaluationStatus: patch.evaluationStatus,
        needsLlmRetry: patch.needsLlmRetry,
        ...(listingRemovedHttp ? { status: 'REJECTED' } : {}),
      },
    });
  } catch (err) {
    const safeMsg = redactSecrets((err as Error)?.message || 'Failed to re-verify job description.', 220);
    console.error('[Re-Verify JD API] Error:', safeMsg);
    return NextResponse.json({ error: safeMsg }, { status: 500 });
  }
}
