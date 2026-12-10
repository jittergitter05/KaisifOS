import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { isAuthorizedRequest, isSameOriginRequest } from '@/lib/auth';
import { getCandidateProfileAsync } from '@/lib/profile';
import { evaluateJobWithFreeChain } from '@/lib/llm';
import { checkRateLimit, extractClientIp } from '@/lib/rate-limit';
import { extractJsonLdJobPostings, safePublicFetch } from '@/lib/career-scraper';
import { decodeAndStripHtml } from '@/lib/eligibility';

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
      cookieStore.get('kaisifos_auth')?.value,
      cookieStore.get('kaisifos_locked')?.value
    );
    const ip = extractClientIp(req.headers);
    const limitResult = checkRateLimit(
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
    let fetchWarning: string | undefined;
    let postedAt: string | null = null;
    let validThrough: string | null = null;

    // Optional URL auto-extraction via SSRF-safe public fetch when user pastes a job posting link
    if (rawUrl && /^https?:\/\//i.test(rawUrl) && description.length < 180) {
      const fetched = await safePublicFetch(rawUrl, {
        headers: {
          'User-Agent': 'KaisifOS-JobReader/1.0 (+https://github.com)',
          Accept: 'text/html,application/xhtml+xml,application/json',
        },
        timeoutMs: 3500,
        maxRedirects: 3,
      });

      if (fetched.status === 404 || fetched.status === 410) {
        fetchWarning = `Job posting URL returned HTTP ${fetched.status} — this listing appears to be closed or removed.`;
        description = `${description}\nThis job posting is no longer available (HTTP ${fetched.status} — position has been filled or closed).`.trim();
      } else if (fetched.ok && fetched.text) {
        extractedFromUrl = true;
        const ldJobs = extractJsonLdJobPostings(fetched.text, fetched.finalUrl);
        if (ldJobs.length > 0) {
          const j = ldJobs[0];
          if (!title) title = j.title;
          if (!company) company = j.company;
          if (!location) location = j.location;
          if (!salary && j.salary && j.salary !== 'Direct Career Page') salary = j.salary;
          if (j.postedAt) postedAt = j.postedAt;
          if (j.validThrough) validThrough = j.validThrough;
          if (j.description.length > description.length) {
            description = j.description.slice(0, 12000);
          }
        } else {
          const titleTag = fetched.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
          const h1Tag = fetched.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '';
          const cleanH1 = decodeAndStripHtml(h1Tag).trim();
          const cleanTitle = decodeAndStripHtml(titleTag).split(/[|–—-]/)[0]?.trim() || '';
          if (!title) title = (cleanH1.length >= 4 && cleanH1.length <= 120 ? cleanH1 : cleanTitle) || 'Open Role';
          if (!company) company = inferCompanyFromHost(fetched.finalUrl);
          const mainMatch = fetched.text.match(/<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i);
          const extractedText = decodeAndStripHtml(mainMatch ? mainMatch[1] : fetched.text).slice(0, 12000);
          if (extractedText.length > description.length) {
            description = extractedText;
          }
        }
      } else {
        fetchWarning = fetched.error || 'Could not read that URL directly — paste the job description text instead.';
      }
    }

    const job = {
      title: title || 'Associate Product Manager',
      company: company || 'Target Company',
      location: location || 'Hyderabad / Remote',
      salary: salary || 'Not listed',
      description,
      postedAt,
      validThrough,
    };

    const profile = await getCandidateProfileAsync();
    const evaluation = await evaluateJobWithFreeChain(job, profile, {
      totalBudgetMs: Math.max(2500, 7400 - (Date.now() - routeStart)),
    });
    return NextResponse.json({
      ...evaluation,
      extracted_job: {
        title: job.title,
        company: job.company,
        location: job.location,
        salary: job.salary,
        url: rawUrl || undefined,
        extracted_from_url: extractedFromUrl,
        fetch_warning: fetchWarning,
      },
    });
  } catch (err) {
    console.error('[Evaluate API] Error:', err);
    return NextResponse.json({ error: 'Failed to evaluate job' }, { status: 500 });
  }
}
