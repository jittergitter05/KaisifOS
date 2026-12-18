import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  isSameOriginRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import {
  type CandidateGeoScope,
  FORK_PROFILE_TEMPLATES,
  CandidateProfile,
  DEFAULT_ATS_COMPANIES,
  DEFAULT_CAREER_URLS,
  getCandidateProfileAsync,
  saveCandidateProfileAsync,
  sanitizeProofMetrics,
  parseWorkdayBoardTarget,
  type WorkdayBoardTarget,
} from '@/lib/profile';
import { sanitizeHttpUrl, validateSafePublicUrl } from '@/lib/utils';
import { checkRateLimitAsync, extractClientIp } from '@/lib/rate-limit';
import { siteConfig } from '@/config/site';

function sanitizeStringArray(val: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(val)) return fallback;
  return val
    .map((item) => String(item ?? '').trim())
    .filter((item) => item.length > 0 && item.length <= 300)
    .slice(0, 100);
}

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
    const profile = await getCandidateProfileAsync();
    if (isPublic) {
      // Return only non-PII public display fields (never email, salary floors, private ATS targets, or synthesizer URL)
      return NextResponse.json({
        system_name: profile.system_name || siteConfig.name,
        name: profile.name,
        experience_level: profile.experience_level,
        portfolio: sanitizeHttpUrl(profile.portfolio, 300),
        key_metrics: Array.isArray(profile.key_metrics) ? profile.key_metrics.slice(0, 4) : [],
        target_roles: Array.isArray(profile.target_roles) ? profile.target_roles.slice(0, 6) : [],
        target_cities: Array.isArray(profile.target_cities) ? profile.target_cities.slice(0, 6) : [],
      });
    }
    return NextResponse.json(profile);
  } catch (e) {
    console.error('[Profile] Read error:', e);
    return NextResponse.json({ error: 'Failed to read profile' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request.headers)) {
    return NextResponse.json({ error: 'Cross-origin request blocked.' }, { status: 403 });
  }

  const ip = extractClientIp(request.headers);
  const limit = await checkRateLimitAsync(`profile:write:${ip}`, 30, 5 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.` },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  const cookieStore = cookies();
  const authCookie = readAuthTokenFromCookies(cookieStore);
  const lockedCookie = cookieStore.get(LOCKED_COOKIE_NAME)?.value;

  try {
    const authorized = await isAuthorizedRequest(authCookie, lockedCookie);
    if (!authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();

    if (body.presetKey && typeof body.presetKey === 'string' && FORK_PROFILE_TEMPLATES[body.presetKey]) {
      const preset = FORK_PROFILE_TEMPLATES[body.presetKey];
      const saveRes = await saveCandidateProfileAsync(preset);
      if (!saveRes.ok) {
        return NextResponse.json({ error: saveRes.error }, { status: 503 });
      }
      return NextResponse.json({
        success: true,
        profile: saveRes.profile,
        persistenceMode: saveRes.persistenceMode,
        cloudSaved: saveRes.cloudSaved,
        localSaved: saveRes.localSaved,
        warning: saveRes.warning,
      });
    }

    if (!body.name || typeof body.name !== 'string' || body.name.trim().length === 0) {
      return NextResponse.json({ error: 'Missing or invalid field: name' }, { status: 400 });
    }
    if (!Array.isArray(body.target_roles) || body.target_roles.length === 0) {
      return NextResponse.json(
        { error: 'Missing or invalid field: target_roles (must be a non-empty array)' },
        { status: 400 }
      );
    }
    if (!Array.isArray(body.target_cities) || body.target_cities.length === 0) {
      return NextResponse.json(
        { error: 'Missing or invalid field: target_cities (must be a non-empty array)' },
        { status: 400 }
      );
    }
    if (!Array.isArray(body.skills)) {
      return NextResponse.json(
        { error: 'Missing or invalid field: skills (must be an array)' },
        { status: 400 }
      );
    }

    const current = await getCandidateProfileAsync();

    // Explicitly whitelist and sanitize all CandidateProfile fields (prevents prototype pollution / arbitrary key injection)
    const sanitizeWorkdayList = (
      val: unknown,
      fallback: Array<string | WorkdayBoardTarget> = []
    ): WorkdayBoardTarget[] => {
      const source = Array.isArray(val) ? val : fallback;
      const out: WorkdayBoardTarget[] = [];
      const seen = new Set<string>();
      for (const item of source) {
        const parsed = parseWorkdayBoardTarget(item);
        if (!parsed) continue;
        const k = `${parsed.tenant}::${parsed.site}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(parsed);
        if (out.length >= 16) break;
      }
      return out;
    };

    const VALID_GEO_SCOPES = new Set<CandidateGeoScope>([
      'target_cities_only',
      'target_cities_and_india_remote',
      'relocate_india',
      'global_remote',
    ]);
    const requestedGeoScope =
      typeof body.geo_scope === 'string' && VALID_GEO_SCOPES.has(body.geo_scope as CandidateGeoScope)
        ? (body.geo_scope as CandidateGeoScope)
        : undefined;

    const syncedOpenReloc = requestedGeoScope
      ? requestedGeoScope === 'relocate_india' || requestedGeoScope === 'global_remote'
      : typeof body.open_to_relocation === 'boolean'
      ? body.open_to_relocation
      : current.open_to_relocation;

    const syncedWilling = requestedGeoScope
      ? syncedOpenReloc
      : typeof body.relocation_preference?.willing === 'boolean'
      ? body.relocation_preference.willing
      : Boolean(syncedOpenReloc);

    const emailStr = String(body.email ?? current.email ?? '').trim().slice(0, 120);
    if (emailStr && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) {
      return NextResponse.json({ error: 'Please provide a valid email address.' }, { status: 400 });
    }

    const rawLpa = Number(body.min_salary_lpa ?? current.min_salary_lpa ?? 8);
    const rawUsd = Number(body.min_salary_usd_annual ?? current.min_salary_usd_annual ?? 30000);
    const rawExp = Number(body.experience_years ?? current.experience_years ?? 0);
    const safeLpa = Number.isFinite(rawLpa) ? Math.max(0, Math.min(500, rawLpa)) : (current.min_salary_lpa ?? 8);
    const safeUsd = Number.isFinite(rawUsd) ? Math.max(0, Math.min(2_000_000, rawUsd)) : (current.min_salary_usd_annual ?? 30000);
    const safeExp = Number.isFinite(rawExp) ? Math.max(0, Math.min(50, rawExp)) : (current.experience_years ?? 0);

    const derivedGeoScope =
      requestedGeoScope ??
      (typeof body.open_to_relocation === 'boolean' && body.open_to_relocation !== current.open_to_relocation
        ? body.open_to_relocation
          ? 'relocate_india'
          : 'target_cities_and_india_remote'
        : current.geo_scope);

    const updatedProfile: CandidateProfile = {
      system_name: String(body.system_name || current.system_name || siteConfig.name).trim().slice(0, 80),
      name: String(body.name).trim().slice(0, 120),
      email: emailStr,
      target_roles: sanitizeStringArray(body.target_roles, current.target_roles),
      target_cities: sanitizeStringArray(body.target_cities, current.target_cities),
      open_to_relocation: syncedOpenReloc,
      geo_scope: derivedGeoScope,
      enable_internshala:
        typeof body.enable_internshala === 'boolean'
          ? body.enable_internshala
          : Boolean(current.enable_internshala),
      enable_third_party_feeds:
        typeof body.enable_third_party_feeds === 'boolean'
          ? body.enable_third_party_feeds
          : Boolean(current.enable_third_party_feeds),
      relocation_preference: {
        willing: syncedWilling,
        requirements: sanitizeStringArray(
          body.relocation_preference?.requirements,
          current.relocation_preference?.requirements
        ),
        preferred_regions: sanitizeStringArray(
          body.relocation_preference?.preferred_regions,
          current.relocation_preference?.preferred_regions
        ),
        avoid: sanitizeStringArray(
          body.relocation_preference?.avoid,
          current.relocation_preference?.avoid
        ),
      },
      min_salary_lpa: safeLpa,
      min_salary_usd_annual: safeUsd,
      experience_years: safeExp,
      experience_level: String(body.experience_level ?? current.experience_level ?? 'Fresher / Entry Level')
        .trim()
        .slice(0, 120),
      portfolio: sanitizeHttpUrl(body.portfolio ?? current.portfolio ?? '', 300),
      first_name: String(body.first_name ?? current.first_name ?? '').trim().slice(0, 80),
      last_name: String(body.last_name ?? current.last_name ?? '').trim().slice(0, 80),
      phone: String(body.phone ?? current.phone ?? '').trim().slice(0, 40),
      country: String(body.country ?? current.country ?? '').trim().slice(0, 80),
      current_city: String(body.current_city ?? current.current_city ?? '').trim().slice(0, 80),
      linkedin_url: sanitizeHttpUrl(body.linkedin_url ?? current.linkedin_url ?? '', 300),
      notice_period: String(body.notice_period ?? current.notice_period ?? '').trim().slice(0, 60),
      current_ctc_lpa: String(body.current_ctc_lpa ?? current.current_ctc_lpa ?? '').trim().slice(0, 40),
      current_company: String(body.current_company ?? current.current_company ?? '').trim().slice(0, 120),
      current_designation: String(body.current_designation ?? current.current_designation ?? '').trim().slice(0, 120),
      eeo_gender: String(body.eeo_gender ?? current.eeo_gender ?? '').trim().slice(0, 60),
      work_history: Array.isArray(body.work_history)
        ? body.work_history
            .slice(0, 10)
            .map((w: Record<string, unknown>) => ({
              company: String(w?.company || '').trim().slice(0, 120),
              title: String(w?.title || '').trim().slice(0, 120),
              start: String(w?.start || '').trim().slice(0, 32),
              end: String(w?.end || '').trim().slice(0, 32),
              current: Boolean(w?.current),
            }))
            .filter((w: { company: string; title: string }) => w.company || w.title)
        : current.work_history,
      key_metrics: Array.isArray(body.key_metrics)
        ? sanitizeProofMetrics(body.key_metrics)
        : sanitizeProofMetrics(current.key_metrics),
      skills: sanitizeStringArray(body.skills, current.skills),
      languages: sanitizeStringArray(body.languages, current.languages),
      resume_synthesizer_url: sanitizeHttpUrl(
        body.resume_synthesizer_url ?? current.resume_synthesizer_url ?? '',
        300
      ),
      ats_companies: {
        greenhouse: sanitizeStringArray(
          body.ats_companies?.greenhouse,
          current.ats_companies?.greenhouse ?? DEFAULT_ATS_COMPANIES.greenhouse
        ),
        lever: sanitizeStringArray(
          body.ats_companies?.lever,
          current.ats_companies?.lever ?? DEFAULT_ATS_COMPANIES.lever
        ),
        ashby: sanitizeStringArray(
          body.ats_companies?.ashby,
          current.ats_companies?.ashby ?? DEFAULT_ATS_COMPANIES.ashby
        ),
        workable: sanitizeStringArray(
          body.ats_companies?.workable,
          current.ats_companies?.workable ?? DEFAULT_ATS_COMPANIES.workable ?? []
        ),
        smartrecruiters: sanitizeStringArray(
          body.ats_companies?.smartrecruiters,
          current.ats_companies?.smartrecruiters ?? DEFAULT_ATS_COMPANIES.smartrecruiters ?? []
        ),
        recruitee: sanitizeStringArray(
          body.ats_companies?.recruitee,
          current.ats_companies?.recruitee ?? DEFAULT_ATS_COMPANIES.recruitee ?? []
        ),
        workday: sanitizeWorkdayList(
          body.ats_companies?.workday,
          current.ats_companies?.workday ?? DEFAULT_ATS_COMPANIES.workday ?? []
        ),
      },
      career_urls: Array.isArray(body.career_urls)
        ? body.career_urls
            .map((u: unknown) => String(u ?? '').trim())
            .filter((u: string) => validateSafePublicUrl(u, { allowLocalDev: false }).ok)
            .slice(0, 20)
        : current.career_urls ?? DEFAULT_CAREER_URLS,
    };

    const saveRes = await saveCandidateProfileAsync(updatedProfile);
    if (!saveRes.ok) {
      return NextResponse.json({ error: saveRes.error }, { status: 503 });
    }

    return NextResponse.json({
      success: true,
      profile: saveRes.profile,
      persistenceMode: saveRes.persistenceMode,
      cloudSaved: saveRes.cloudSaved,
      localSaved: saveRes.localSaved,
      warning: saveRes.warning,
    });
  } catch (e) {
    console.error('[Profile] Write error:', e);
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }
}
