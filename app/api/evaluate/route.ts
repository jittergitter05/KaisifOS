import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { getCandidateProfileAsync } from '@/lib/profile';
import { evaluateJobWithFreeChain } from '@/lib/llm';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import { extractSingleJobFromUrl } from '@/lib/career-scraper';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;

function inferCompanyFromHost(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '');
    const parts = host.split('.');
    const root = parts.length >= 2 && /^(careers|jobs|apply|boards)$/i.test(parts[0]) ? parts[1] : parts[0];
    return root ? root.charAt(0).toUpperCase() + root.slice(1) : 'Company';
  } catch {
    return 'Company';
  }
}

export async function POST(req: NextRequest) {
  const routeStart = Date.now();
  try {
    if (!isSameOriginRequest(req.headers)) {
      return NextResponse.json({ error: 'Cross-origin evaluation request blocked.' }, { status: 403 });
    }
    const cookieStore = cookies();
    const isAuthed = await isAuthorizedRequest(
      readAuthTokenFromCookies(cookieStore),
      cookieStore.get(LOCKED_COOKIE_NAME)?.value
    );
    const ip = extractClientIp(req.headers);
    const limitResult = await checkRateLimitAsync(
      `evaluate:${isAuthed ? 'auth' : 'pub'}:${ip}`,
      isAuthed ? 120 : 25,
      5 * 60 * 1000
    );
    if (!limitResult.allowed) {
      return NextResponse.json(
        { error: `Evaluation rate limit reached. Retry in ${limitResult.retryAfterSeconds}s.` },
        {
          status: 429,
          headers: { 'Retry-After': String(limitResult.retryAfterSeconds) },
        }
      );
    }

    const body = await req.json();
    let title = String(body.title || '').trim().slice(0, 200);
    let company = String(body.company || '').trim().slice(0, 160);
    let location = String(body.location || '').trim().slice(0, 160);
    let salary = String(body.salary || '').trim().slice(0, 120);
    let description = String(body.description || '').trim().slice(0, 12000);
    const rawUrl = String(body.url || '').trim().slice(0, 600);
    let extractedFromUrl = false;
    let fetchBlocked = false;
    let fetchClosed = false;
    let fetchWarning: string | undefined;
    let postedAt: string | null = null;
    let validThrough: string | null = null;

    // Auto-extract via direct ATS JSON APIs & SSRF-safe HTML/JSON-LD when a job URL is supplied without manual JD text
    if (rawUrl && /^https?:\/\//i.test(rawUrl) && description.length < 180) {
      const extracted = await extractSingleJobFromUrl(rawUrl);
      if (extracted.closed) {
        fetchClosed = true;
        fetchWarning = extracted.error;
        description = `${description}\n${extracted.error || 'This job posting is no longer available (position closed or removed).'}`.trim();
      } else if (extracted.blocked) {
        fetchBlocked = true;
        fetchWarning = extracted.error;
      } else if (extracted.ok && extracted.job) {
        extractedFromUrl = true;
        const j = extracted.job;
        if (!title && j.title) title = j.title;
        if (!company && j.company) company = j.company;
        if (!location && j.location) location = j.location;
        if ((!salary || salary === 'Not listed') && j.salary && j.salary !== 'Direct Career Page') {
          salary = j.salary;
        }
        if (j.postedAt) postedAt = j.postedAt;
        if (j.validThrough) validThrough = j.validThrough;
        if ((j.description || '').length > description.length) {
          description = String(j.description).slice(0, 12000);
        }
      } else {
        fetchWarning =
          extracted.error ||
          'Could not read that URL directly — paste the job description text instead.';
      }
    }

    if (fetchBlocked && description.length < 80) {
      return NextResponse.json({
        eligible: false,
        score: 0,
        role_type: 'Unable to Verify (Blocked)',
        hard_reject_reasons: [],
        match_reasons: [],
        gap: fetchWarning || 'Automated fetch was blocked by the target site. Paste the JD text manually to evaluate accurately.',
        resume_angle: '',
        dm_draft: '',
        engine_used: 'URL Extraction Blocked',
        fetch_blocked: true,
        extracted_job: {
          title: title || 'Blocked Job Page',
          company: company || inferCompanyFromHost(rawUrl),
          location: location || '',
          salary: salary || 'Not listed',
          url: rawUrl,
          extracted_from_url: false,
          fetch_blocked: true,
          fetch_warning: fetchWarning,
        },
      });
    }

    const job = {
      title: title || 'Open Role',
      company: company || 'Target Company',
      location: location || '',
      salary: salary || 'Not listed',
      description,
      postedAt,
      validThrough,
    };

    const profile = await getCandidateProfileAsync();
    const evaluation = await evaluateJobWithFreeChain(job, profile, {
      totalBudgetMs: Math.max(2500, 12000 - (Date.now() - routeStart)),
    });
    return NextResponse.json({
      ...evaluation,
      fetch_blocked: false,
      fetch_closed: fetchClosed,
      extracted_job: {
        title: job.title,
        company: job.company,
        location: job.location,
        salary: job.salary,
        description: extractedFromUrl ? job.description.slice(0, 6000) : undefined,
        url: rawUrl || undefined,
        extracted_from_url: extractedFromUrl,
        fetch_blocked: fetchBlocked,
        fetch_closed: fetchClosed,
        fetch_warning: fetchWarning,
      },
    });
  } catch (err) {
    console.error('[Evaluate API] Error:', err);
    return NextResponse.json({ error: 'Failed to evaluate job' }, { status: 500 });
  }
}
