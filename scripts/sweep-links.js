#!/usr/bin/env node
/**
 * Standalone daily dead-link sweep for KaisifOS.
 * Checks active NEW / SHORTLISTED job URLs in Neon Postgres and archives confirmed
 * HTTP 404 / 410 / expired / applications-closed postings automatically.
 */
import {
  getNeonPipelineJobs,
  isNeonPostgresConfigured,
  updateNeonJobFields,
} from '../lib/neon-db.js';

const CLOSED_TEXT_RE =
  /\b(?:this job has expired|no longer accepting applications|applications are closed for this job|applications are closed|position has been filled|this role has been closed|this posting is no longer available|job is no longer available|looks like this career opportunity is no longer available|career opportunity is no longer available|sorry, this job is closed|this vacancy has expired|listing has expired|404\s*[-–—]?\s*page not found)\b/i;

function isPrivateOrUnsafeUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return true;
    const h = u.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '169.254.169.254' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
      /linkedin\.com|glassdoor\.|indeed\./i.test(h)
    );
  } catch {
    return true;
  }
}

async function checkUrlClosed(url) {
  if (!url || isPrivateOrUnsafeUrl(url)) return { closed: false, skipped: true };
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'KaisifOS-LinkSweep/1.0 (+https://github.com)' },
      signal: AbortSignal.timeout(4500),
    });
    if (res.status === 404 || res.status === 410) {
      return { closed: true, reason: `Official posting returned HTTP ${res.status} (closed/removed).` };
    }
    if (res.ok) {
      const text = (await res.text()).slice(0, 6000).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const titleMatch = text.slice(0, 200);
      if (/^(?:page not found|404|job not found)/i.test(titleMatch.trim()) || CLOSED_TEXT_RE.test(text)) {
        return { closed: true, reason: 'Posting page states applications are closed or expired.' };
      }
    }
    return { closed: false };
  } catch {
    return { closed: false };
  }
}

async function main() {
  if (!isNeonPostgresConfigured()) {
    console.log('[Sweep] DATABASE_URL unset — skipping dead-link sweep.');
    return;
  }
  const maxCheck = Math.min(60, Math.max(5, Number(process.env.SWEEP_MAX_JOBS || 35)));
  const jobs = (await getNeonPipelineJobs({ includeRetryPending: true })) || [];
  const targets = jobs
    .filter((j) => (j.status === 'NEW' || j.status === 'SHORTLISTED') && j.url && !isPrivateOrUnsafeUrl(j.url))
    .slice(0, maxCheck);

  let checked = 0;
  let archived = 0;
  for (let i = 0; i < targets.length; i += 4) {
    const batch = targets.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (job) => {
        const verdict = await checkUrlClosed(job.url);
        if (!verdict.skipped) checked += 1;
        if (verdict.closed) {
          const ok = await updateNeonJobFields(
            { id: job.id, canonicalKey: job.canonicalKey },
            {
              status: 'REJECTED',
              score: 0,
              evaluationStatus: 'REJECTED_GATE',
              needsLlmRetry: false,
              reasons: verdict.reason,
            }
          );
          if (ok) {
            archived += 1;
            console.log(`[Sweep] Archived closed: ${job.company} — ${job.title} (${verdict.reason})`);
          }
        }
      })
    );
    void results;
  }
  console.log(`[Sweep] Done: checked ${checked} active links, archived ${archived} closed/expired listings.`);
}

main().catch((err) => {
  console.warn('[Sweep] Non-fatal error:', err?.message || err);
});
