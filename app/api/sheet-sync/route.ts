import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import {
  getAllSheetRows,
  getPublicStats,
  getStorageHealthInfo,
  isCloudSheetsConfigured,
  isNeonPostgresConfigured,
  resolveRuntimeDataDir,
  updateLocalJobRow,
  batchUpdateLocalJobRows,
  appendLocalJobRecordDetailed,
  appendCloudSheetRecord,
  updateCloudSheetRowFields,
  batchUpdateCloudSheetRows,
  upsertNeonCanonicalJob,
  updateNeonJobFields,
  batchUpdateNeonJobStage,
  getNeonTelemetrySummary,
  sanitizePlainField,
} from '@/lib/sheets';
import {
  cleanupNeonWorkspaceData,
  computeMetricsVersionHash,
  getNeonPipelineJobs,
} from '@/lib/neon-db.js';
import { getCandidateProfileAsync } from '@/lib/profile';
import { deterministicEvaluateJob } from '@/lib/llm';
import { extractSingleJobFromUrl } from '@/lib/career-scraper';
import { computePipelineStats } from '@/lib/stats';
import { buildCanonicalJobKey, detectSource, sanitizeHttpUrl } from '@/lib/utils';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';

const ALLOWED_STATUSES = new Set([
  'NEW',
  'SHORTLISTED',
  'OUTREACH_DRAFTED',
  'APPLIED',
  'REPLIED',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
  'WITHDRAWN',
  'GHOSTED',
  'IGNORED',
  'ARCHIVED',
]);

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const isPublic = searchParams.get('public') === 'true';

  if (!isPublic) {
    const cookieStore = cookies();
    const authCookie = readAuthTokenFromCookies(cookieStore);
    const lockedCookie = cookieStore.get(LOCKED_COOKIE_NAME)?.value;
    if (!(await isAuthorizedRequest(authCookie, lockedCookie))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  try {
    if (isPublic) {
      const stats = await getPublicStats();
      return NextResponse.json(stats);
    }

    const includeRaw = searchParams.get('includeRaw') === '1';
    const [{ rows, mode, cloudError, richRecords }, telemetry] = await Promise.all([
      getAllSheetRows(),
      isNeonPostgresConfigured() ? getNeonTelemetrySummary() : Promise.resolve(null),
    ]);
    const storageHealth = getStorageHealthInfo(cloudError);

    const jobs =
      Array.isArray(richRecords) && richRecords.length > 0
        ? richRecords.map((rec, idx) => ({
            rowId: idx + 2,
            id: rec.id,
            canonicalKey: rec.canonicalKey,
            date: rec.date || '',
            title: rec.title,
            company: rec.company,
            location: rec.location || '',
            salary: rec.salary || '',
            score: rec.score,
            reasons: rec.reasons,
            gap: rec.gap,
            url: rec.url,
            dm: rec.dm,
            emailDraft: rec.emailDraft || '',
            resumeAngle: rec.resumeAngle,
            status: rec.status || 'NEW',
            source: detectSource(rec.id || ''),
            evaluationStatus: rec.evaluationStatus,
            needsLlmRetry: rec.needsLlmRetry,
            sourcesSeen: rec.sourcesSeen || [],
            appliedAt: rec.appliedAt ?? null,
            lastFollowUpAt: rec.lastFollowUpAt ?? null,
            followUpCount: rec.followUpCount ?? 0,
            lastReplySummary: rec.lastReplySummary || '',
            lastReplyClassification: rec.lastReplyClassification || '',
            descriptionSnippet: rec.descriptionSnippet || '',
            subscores: rec.subscores || undefined,
            jdClauses: rec.jdClauses || undefined,
            applyKit: (rec as unknown as { applyKit?: Record<string, unknown> }).applyKit || undefined,
            metricsVersion: (rec as unknown as { metricsVersion?: string }).metricsVersion || '',
          }))
        : rows.slice(1).map((r, idx) => ({
            rowId: idx + 2,
            date: r[0] || '',
            id: r[1] || `row_${idx + 2}`,
            title: r[2] || 'Untitled Role',
            company: r[3] || 'Unknown',
            score: Number(r[4]) || 0,
            reasons: r[5] || '',
            gap: r[6] || '',
            url: r[7] || '',
            dm: r[8] || '',
            resumeAngle: r[9] || '',
            status: r[10] || 'NEW',
            source: detectSource(r[1] || ''),
          }));

    const stats = computePipelineStats(jobs);

    return NextResponse.json(
      {
        jobs,
        stats,
        ...(includeRaw ? { rows, richRecords: richRecords || [] } : {}),
        telemetry,
        mode,
        persistenceMode: storageHealth.storageMode,
        cloudError,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    console.error('[sheet-sync GET]', e);
    return NextResponse.json(
      isPublic
        ? {
            jobs_scouted_this_week: 0,
            avg_match_score: 0,
            applications_sent: 0,
            response_rate: '0%',
          }
        : { jobs: [], mode: 'local-store', persistenceMode: 'read-only' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(request.headers);
  const limit = await checkRateLimitAsync(`sheet-sync:write:${ip}`, 120, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  const cookieStore = cookies();
  const authCookie = readAuthTokenFromCookies(cookieStore);
  const lockedCookie = cookieStore.get(LOCKED_COOKIE_NAME)?.value;
  const isAuthed = await isAuthorizedRequest(authCookie, lockedCookie);

  if (!isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    let body: Record<string, any>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const dirInfo = resolveRuntimeDataDir();

    if (body.action === 'cleanup_workspace') {
      const profile = await getCandidateProfileAsync({ bypassCache: true });
      const cleanup = isNeonPostgresConfigured()
        ? await cleanupNeonWorkspaceData(profile, {
            archiveIneligibleNew: body.archiveIneligibleNew !== false,
          })
        : {
            ok: false,
            dedupMerged: 0,
            archivedIneligible: 0,
            scrubbedDrafts: 0,
            migratedSources: 0,
            cleanedProfileMetrics: false,
            error: 'Neon Postgres is not configured.',
          };
      return NextResponse.json({
        success: cleanup.ok,
        ...cleanup,
      });
    }

    if (body.action === 'regenerate_stale_drafts') {
      const profile = await getCandidateProfileAsync({ bypassCache: true });
      const currentMetricsVer = computeMetricsVersionHash(profile.key_metrics);
      const jobsList = isNeonPostgresConfigured()
        ? (await getNeonPipelineJobs({ includeRetryPending: true })) || []
        : [];
      let updatedCount = 0;
      const badPlaceholderRe = /\[Hiring Manager|\[Your Name|\[Candidate|\[Recruiter|\bNothing\b|\.\.|I was impressed by your/i;
      const hasLiteralNothingRe = /\bNothing\b/;
      const candidates = jobsList.filter((job) => {
        if (job.status === 'REJECTED') return false;
        const combined = `${job.dm || ''} ${job.emailDraft || ''} ${job.resumeAngle || ''} ${job.reasons || ''}`;
        const hasPlaceholder =
          /\[Hiring Manager|\[Your Name|\[Candidate|\[Recruiter|\.\.|I was impressed by your/i.test(combined) ||
          hasLiteralNothingRe.test(combined);
        const versionMismatch = Boolean(job.metricsVersion && job.metricsVersion !== currentMetricsVer);
        const legacyUnversioned = !job.metricsVersion;
        return hasPlaceholder || versionMismatch || legacyUnversioned;
      });
      // Bounded parallel batches (4 at a time) for ~3-4x faster regeneration on serverless Neon
      for (let i = 0; i < candidates.length; i += 4) {
        const batch = candidates.slice(i, i + 4);
        const results = await Promise.all(
          batch.map(async (job) => {
            const fresh = deterministicEvaluateJob(
              {
                title: job.title,
                company: job.company,
                location: job.location,
                salary: job.salary,
                description: job.descriptionSnippet || `${job.title} at ${job.company}`,
              },
              profile
            );
            const existingReasons = String(job.reasons || '').trim();
            const keepExistingReasons =
              existingReasons.length > 0 &&
              !badPlaceholderRe.test(existingReasons) &&
              !hasLiteralNothingRe.test(existingReasons);
            const formattedEmailDraft = fresh.cold_email_body
              ? `Subject: ${fresh.cold_email_subject}\n\n${fresh.cold_email_body}`
              : '';
            return updateNeonJobFields(
              { id: job.id, canonicalKey: job.canonicalKey },
              {
                dm: fresh.dm_draft,
                emailDraft: formattedEmailDraft,
                resumeAngle: fresh.resume_angle,
                reasons: keepExistingReasons ? existingReasons : fresh.match_reasons.join(' | '),
                applyKit: null,
                metricsVersion: currentMetricsVer,
              }
            );
          })
        );
        updatedCount += results.filter(Boolean).length;
      }
      return NextResponse.json({
        success: true,
        updatedCount,
        metricsVersion: currentMetricsVer,
      });
    }

    if (body.action === 'sweep_closed_listings') {
      const maxCheck = Math.min(16, Math.max(2, Number(body.maxCheck) || 12));
      const jobsList = isNeonPostgresConfigured()
        ? (await getNeonPipelineJobs({ includeRetryPending: true })) || []
        : [];
      const activeTargets = jobsList
        .filter(
          (j) =>
            (j.status === 'NEW' || j.status === 'SHORTLISTED') &&
            typeof j.url === 'string' &&
            /^https?:\/\//i.test(j.url) &&
            !/linkedin\.com|glassdoor\.|indeed\./i.test(j.url)
        )
        .slice(0, maxCheck);

      let checked = 0;
      let archived = 0;
      const archivedTitles: string[] = [];

      for (let i = 0; i < activeTargets.length; i += 4) {
        const batch = activeTargets.slice(i, i + 4);
        await Promise.all(
          batch.map(async (job) => {
            checked += 1;
            try {
              const res = await extractSingleJobFromUrl(job.url);
              if (res?.closed) {
                const ok = await updateNeonJobFields(
                  { id: job.id, canonicalKey: job.canonicalKey },
                  {
                    status: 'REJECTED',
                    score: 0,
                    evaluationStatus: 'REJECTED_GATE',
                    needsLlmRetry: false,
                    reasons: res.error || 'Listing closed / removed (HTTP 404/410).',
                  }
                );
                if (ok) {
                  archived += 1;
                  archivedTitles.push(`${job.company} — ${job.title}`);
                }
              }
            } catch {
              // Skip transient fetch errors during sweep
            }
          })
        );
      }

      return NextResponse.json({
        success: true,
        ok: true,
        checked,
        archived,
        archivedTitles,
      });
    }

    if (body.action === 'batch_update' && Array.isArray(body.targets)) {
      const normalized = String(body.status || '').toUpperCase().trim();
      if (!ALLOWED_STATUSES.has(normalized)) {
        return NextResponse.json(
          { error: `Invalid status value: ${normalized}` },
          { status: 400 }
        );
      }

      const targets = (body.targets as Array<{ id?: unknown; canonicalKey?: unknown; rowId?: unknown }>)
        .slice(0, 200)
        .map((t) => ({
          id: typeof t.id === 'string' && t.id.trim() ? t.id.trim().slice(0, 120) : undefined,
          canonicalKey:
            typeof t.canonicalKey === 'string' && t.canonicalKey.trim()
              ? t.canonicalKey.trim().slice(0, 180)
              : undefined,
          rowId:
            t.rowId !== undefined && Number.isInteger(Number(t.rowId)) && Number(t.rowId) >= 2
              ? Number(t.rowId)
              : undefined,
        }))
        .filter((t) => t.id || t.canonicalKey || t.rowId);

      if (targets.length === 0) {
        return NextResponse.json(
          { error: 'No valid targets provided for batch update.' },
          { status: 400 }
        );
      }

      let neonCount = 0;
      if (isNeonPostgresConfigured()) {
        try {
          neonCount = await batchUpdateNeonJobStage(targets, normalized);
        } catch (neonErr) {
          console.warn('[sheet-sync] Neon batch update failed:', (neonErr as Error).message);
        }
      }

      let cloudCount = 0;
      let cloudError: string | undefined;
      if (isCloudSheetsConfigured()) {
        try {
          cloudCount = await batchUpdateCloudSheetRows(targets, normalized);
        } catch (cloudErr) {
          cloudError = (cloudErr as Error).message;
          console.warn('[sheet-sync] Cloud batch update failed, trying runtime store:', cloudError);
        }
      }

      const localCount = batchUpdateLocalJobRows(targets, normalized);
      if (neonCount === 0 && cloudCount === 0 && localCount === 0) {
        if (!dirInfo.writable && !isNeonPostgresConfigured() && (!isCloudSheetsConfigured() || cloudError)) {
          return NextResponse.json(
            {
              error:
                cloudError ||
                'Storage is read-only and Neon Postgres / Google Sheets is not writable in this environment.',
            },
            { status: 503 }
          );
        }
        return NextResponse.json(
          { error: 'No matching pipeline records found for batch update.' },
          { status: 404 }
        );
      }

      return NextResponse.json({
        success: true,
        neonCount,
        cloudCount,
        localCount,
        persistenceMode:
          neonCount > 0
            ? 'neon-postgres'
            : cloudCount > 0
            ? 'cloud-sheets'
            : dirInfo.mode === 'ephemeral-tmp'
            ? 'ephemeral-tmp'
            : 'local-disk',
      });
    }

    if (body.action === 'append' && body.job) {
      const { job } = body;
      const dateStr = sanitizePlainField(job.date || new Date().toISOString().split('T')[0], 20);
      const rawStatus = String(job.status || 'NEW').toUpperCase();
      const safeStatus = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : 'NEW';
      const titleStr = sanitizePlainField(job.title || 'Untitled Role', 200);
      const companyStr = sanitizePlainField(job.company || 'Unknown Company', 160);
      const locationStr = sanitizePlainField(job.location || '', 120);
      const idStr = sanitizePlainField(job.id || `manual_${Date.now()}`, 120);
      const urlStr = sanitizeHttpUrl(job.url || '', 500);
      const canonicalKey = buildCanonicalJobKey(companyStr, titleStr, locationStr);

      const descriptionSnippet = sanitizePlainField(
        job.descriptionSnippet || job.description || '',
        4000
      );
      const subscores =
        job.subscores && typeof job.subscores === 'object' ? job.subscores : undefined;
      const jdClauses =
        job.jdClauses && typeof job.jdClauses === 'object' ? job.jdClauses : undefined;

      const record = {
        date: dateStr,
        id: idStr,
        canonicalKey,
        title: titleStr,
        company: companyStr,
        location: locationStr,
        salary: sanitizePlainField(job.salary || '', 120),
        score: Math.max(0, Math.min(100, Math.round(Number(job.score ?? 85)))),
        reasons: sanitizePlainField(
          Array.isArray(job.reasons) ? job.reasons.join(' | ') : String(job.reasons || ''),
          1000
        ),
        gap: sanitizePlainField(job.gap || '', 500),
        url: urlStr,
        dm: sanitizePlainField(job.dm || '', 1500),
        emailDraft: sanitizePlainField(job.emailDraft || '', 2000),
        resumeAngle: sanitizePlainField(job.resumeAngle || '', 500),
        descriptionSnippet,
        subscores,
        jdClauses,
        status: safeStatus,
        evaluationStatus: 'LLM_SCORED' as const,
        needsLlmRetry: false,
        sourcesSeen: [{ source: detectSource(idStr), url: urlStr, id: idStr }],
      };

      let neonSaved = false;
      if (isNeonPostgresConfigured()) {
        try {
          const neonRes = await upsertNeonCanonicalJob({
            canonicalKey,
            id: record.id,
            date: record.date,
            title: record.title,
            company: record.company,
            location: record.location,
            salary: record.salary,
            score: record.score,
            reasons: record.reasons,
            gap: record.gap,
            url: record.url,
            dm: record.dm,
            emailDraft: record.emailDraft,
            resumeAngle: record.resumeAngle,
            descriptionSnippet: record.descriptionSnippet,
            subscores: record.subscores,
            jdClauses: record.jdClauses,
            status: record.status,
            evaluationStatus: 'LLM_SCORED',
            needsLlmRetry: false,
            sourcesSeen: record.sourcesSeen,
          });
          neonSaved = Boolean(neonRes?.ok);
        } catch (neonErr) {
          console.warn('[sheet-sync] Neon append failed:', (neonErr as Error).message);
        }
      }

      let cloudSaved = false;
      let cloudError: string | undefined;
      if (isCloudSheetsConfigured()) {
        try {
          await appendCloudSheetRecord(record);
          cloudSaved = true;
        } catch (cloudErr) {
          cloudError = (cloudErr as Error).message;
          console.warn('[sheet-sync] Cloud append failed, saving to runtime store:', cloudError);
        }
      }

      const localWrite = appendLocalJobRecordDetailed(record);
      if (!neonSaved && !cloudSaved && !localWrite.ok) {
        return NextResponse.json(
          {
            error:
              cloudError ||
              localWrite.error ||
              'Unable to persist record (storage is read-only without writable Neon Postgres or Cloud Sheets).',
          },
          { status: 503 }
        );
      }
      return NextResponse.json({
        success: true,
        record,
        neonSaved,
        cloudSaved,
        localSaved: localWrite.ok,
        persistenceMode: neonSaved
          ? 'neon-postgres'
          : cloudSaved
          ? 'cloud-sheets'
          : localWrite.mode === 'ephemeral-tmp'
          ? 'ephemeral-tmp'
          : 'local-disk',
      });
    }

    const {
      id,
      canonicalKey,
      rowId,
      status,
      dm,
      emailDraft,
      resumeAngle,
      gap,
      score,
      reasons,
      evaluationStatus,
      needsLlmRetry,
      markFollowUpSent,
      lastReplySummary,
      lastReplyClassification,
      appliedAt,
    } = body;
    const targetId = typeof id === 'string' && id.trim() ? id.trim().slice(0, 120) : undefined;
    const targetCanonicalKey =
      typeof canonicalKey === 'string' && canonicalKey.trim()
        ? canonicalKey.trim().slice(0, 180)
        : undefined;
    const numericRowId = rowId !== undefined ? Number(rowId) : undefined;

    if (!targetId && !targetCanonicalKey && (!numericRowId || !Number.isInteger(numericRowId) || numericRowId < 2)) {
      return NextResponse.json({ error: 'Invalid or missing job id / rowId' }, { status: 400 });
    }

    let safeStatus: string | undefined;
    if (status !== undefined) {
      const normalized = String(status).toUpperCase().trim();
      if (!ALLOWED_STATUSES.has(normalized)) {
        return NextResponse.json(
          { error: `Invalid status value: ${normalized}` },
          { status: 400 }
        );
      }
      safeStatus = normalized;
    }

    const patch = {
      status: safeStatus,
      dm: dm !== undefined ? sanitizePlainField(dm, 1500) : undefined,
      emailDraft: emailDraft !== undefined ? sanitizePlainField(emailDraft, 2000) : undefined,
      resumeAngle: resumeAngle !== undefined ? sanitizePlainField(resumeAngle, 500) : undefined,
      gap: gap !== undefined ? sanitizePlainField(gap, 500) : undefined,
      score:
        score !== undefined && Number.isFinite(Number(score))
          ? Math.max(0, Math.min(100, Math.round(Number(score))))
          : undefined,
      reasons:
        reasons !== undefined
          ? sanitizePlainField(Array.isArray(reasons) ? reasons.join(' | ') : reasons, 1000)
          : undefined,
      evaluationStatus:
        evaluationStatus === 'LLM_SCORED' || evaluationStatus === 'DETERMINISTIC_ONLY' || evaluationStatus === 'REJECTED_GATE'
          ? (evaluationStatus as 'LLM_SCORED' | 'DETERMINISTIC_ONLY' | 'REJECTED_GATE')
          : undefined,
      needsLlmRetry: typeof needsLlmRetry === 'boolean' ? needsLlmRetry : undefined,
      markFollowUpSent: markFollowUpSent === true ? true : undefined,
      lastReplySummary:
        lastReplySummary !== undefined ? sanitizePlainField(lastReplySummary, 500) : undefined,
      lastReplyClassification:
        lastReplyClassification !== undefined
          ? sanitizePlainField(lastReplyClassification, 60)
          : undefined,
      appliedAt:
        appliedAt === null
          ? null
          : typeof appliedAt === 'string' && appliedAt.trim() && Number.isFinite(Date.parse(appliedAt))
          ? new Date(appliedAt).toISOString()
          : undefined,
    };

    let neonUpdated = false;
    if (isNeonPostgresConfigured()) {
      try {
        neonUpdated = await updateNeonJobFields(
          { id: targetId, canonicalKey: targetCanonicalKey },
          patch
        );
      } catch (neonErr) {
        console.warn('[sheet-sync] Neon field update failed:', (neonErr as Error).message);
      }
    }

    let cloudUpdated = false;
    let cloudError: string | undefined;
    if (isCloudSheetsConfigured()) {
      try {
        cloudUpdated = await updateCloudSheetRowFields(
          { id: targetId, rowId: numericRowId },
          patch
        );
      } catch (cloudErr) {
        cloudError = (cloudErr as Error).message;
        console.warn('[sheet-sync] Cloud field update failed, updating runtime store:', cloudError);
      }
    }

    const localUpdated = updateLocalJobRow(
      { id: targetId, canonicalKey: targetCanonicalKey, rowId: numericRowId },
      patch
    );
    if (!neonUpdated && !cloudUpdated && !localUpdated) {
      if (!dirInfo.writable && !isNeonPostgresConfigured() && (!isCloudSheetsConfigured() || cloudError)) {
        return NextResponse.json(
          {
            error:
              cloudError ||
              'Storage is read-only and Neon Postgres / Google Sheets update failed in this environment.',
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { error: 'Matching pipeline record was not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      neonUpdated,
      cloudUpdated,
      localUpdated,
      persistenceMode: neonUpdated
        ? 'neon-postgres'
        : cloudUpdated
        ? 'cloud-sheets'
        : dirInfo.mode === 'ephemeral-tmp'
        ? 'ephemeral-tmp'
        : 'local-disk',
    });
  } catch (e) {
    console.error('[sheet-sync POST]', e);
    return NextResponse.json({ error: 'Operation failed' }, { status: 500 });
  }
}

export const PATCH = POST;
