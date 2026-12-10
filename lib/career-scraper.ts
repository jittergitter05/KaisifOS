import { validateSafePublicUrl } from './utils';
import { decodeAndStripHtml } from './eligibility';
import {
  parseWorkdayBoardTarget,
  type WorkdayBoardTarget,
} from './profile-presets';

export interface ScrapedCareerJob {
  id: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  description: string;
  url: string;
  source: string;
  postedAt?: string | null;
  validThrough?: string | null;
}

export interface CareerFetchResult {
  jobs: ScrapedCareerJob[];
  failedBoards: string[];
  truncatedBoards: number;
}

const MAX_BOARDS_PER_SOURCE = 12;

function stripHtml(html: string): string {
  return decodeAndStripHtml(html);
}

function slugToTitleCase(slug: string): string {
  return slug
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function stableShortHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function inferCompanyFromUrl(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '');
    const parts = host.split('.');
    const root = parts.length >= 2 && /^(careers|jobs|apply)$/i.test(parts[0]) ? parts[1] : parts[0];
    return slugToTitleCase(root || 'Company');
  } catch {
    return 'Company';
  }
}

export function detectEmbeddedAtsBoards(html: string): {
  greenhouse: string[];
  lever: string[];
  ashby: string[];
  workable: string[];
  smartrecruiters: string[];
  recruitee: string[];
  workday: WorkdayBoardTarget[];
} {
  const gh = new Set<string>();
  const lv = new Set<string>();
  const ash = new Set<string>();
  const wk = new Set<string>();
  const sr = new Set<string>();
  const rc = new Set<string>();
  const wdMap = new Map<string, WorkdayBoardTarget>();

  for (const m of html.matchAll(/boards(?:-api)?\.greenhouse\.io\/(?:v1\/boards\/)?([a-z0-9_-]+)/gi)) {
    if (m[1] && !['embed', 'v1', 'assets'].includes(m[1].toLowerCase())) gh.add(m[1].toLowerCase());
  }
  for (const m of html.matchAll(/(?:jobs|api)\.lever\.co\/(?:v0\/postings\/)?([a-z0-9_-]+)/gi)) {
    if (m[1] && !['v0', 'assets'].includes(m[1].toLowerCase())) lv.add(m[1].toLowerCase());
  }
  for (const m of html.matchAll(/jobs\.ashbyhq\.com\/([a-z0-9_-]+)/gi)) {
    if (m[1]) ash.add(m[1].toLowerCase());
  }
  for (const m of html.matchAll(/apply\.workable\.com\/(?:api\/v[13]\/widget\/accounts\/)?([a-z0-9_-]+)/gi)) {
    if (m[1] && !['api', 'j', 'assets'].includes(m[1].toLowerCase())) wk.add(m[1].toLowerCase());
  }
  for (const m of html.matchAll(/(?:jobs|careers)\.smartrecruiters\.com\/([a-z0-9_-]+)/gi)) {
    if (m[1]) sr.add(m[1]);
  }
  for (const m of html.matchAll(/([a-z0-9-]+)\.recruitee\.com/gi)) {
    if (m[1] && m[1].toLowerCase() !== 'www') rc.add(m[1].toLowerCase());
  }
  for (const m of html.matchAll(
    /https?:\/\/([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([a-zA-Z0-9_-]+)/gi
  )) {
    const parsed = parseWorkdayBoardTarget({ tenant: m[1], host: m[2], site: m[3] });
    if (parsed) {
      wdMap.set(`${parsed.tenant}::${parsed.site}`, parsed);
    }
  }

  return {
    greenhouse: Array.from(gh),
    lever: Array.from(lv),
    ashby: Array.from(ash),
    workable: Array.from(wk),
    smartrecruiters: Array.from(sr),
    recruitee: Array.from(rc),
    workday: Array.from(wdMap.values()),
  };
}

export function extractJsonLdJobPostings(
  html: string,
  baseUrl: string,
  fallbackCompany?: string
): ScrapedCareerJob[] {
  const jobs: ScrapedCareerJob[] = [];
  const companyFallback = fallbackCompany || inferCompanyFromUrl(baseUrl);
  const scriptRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(scriptRegex)) {
    const rawJson = (match[1] || '').trim();
    if (!rawJson) continue;
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const candidates: Array<Record<string, any>> = [];
      const collect = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(collect);
          return;
        }
        const obj = node as Record<string, any>;
        if (Array.isArray(obj['@graph'])) {
          obj['@graph'].forEach(collect);
        }
        const typeVal = obj['@type'];
        const isJob =
          typeVal === 'JobPosting' ||
          (Array.isArray(typeVal) && typeVal.includes('JobPosting'));
        if (isJob) candidates.push(obj);
      };
      collect(parsed);

      for (const item of candidates.slice(0, 15)) {
        const title = String(item.title || '').trim();
        if (!title) continue;
        const company = String(item.hiringOrganization?.name || companyFallback).trim();
        let resolvedUrl = baseUrl;
        const rawApplyUrl = item.url || item.sameAs || item.applicationContact?.url;
        if (typeof rawApplyUrl === 'string' && rawApplyUrl.trim()) {
          try {
            resolvedUrl = new URL(rawApplyUrl.trim(), baseUrl).toString();
          } catch {
            resolvedUrl = baseUrl;
          }
        }

        let location = 'Remote / Hybrid';
        const locObj = Array.isArray(item.jobLocation) ? item.jobLocation[0] : item.jobLocation;
        const addr = locObj?.address;
        if (addr && typeof addr === 'object') {
          const parts = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
            .map((x) => String(x || '').trim())
            .filter(Boolean);
          if (parts.length > 0) location = parts.join(', ');
        } else if (item.jobLocationType === 'TELECOMMUTE') {
          location = 'Remote';
        }

        let salary = 'Direct Career Page';
        const salVal = item.baseSalary?.value;
        if (salVal?.minValue || salVal?.value) {
          const cur = item.baseSalary?.currency || '';
          const minV = salVal.minValue ?? salVal.value;
          const maxV = salVal.maxValue ? ` - ${salVal.maxValue}` : '';
          salary = `${cur} ${minV}${maxV}`.trim();
        }

        jobs.push({
          id: `career_${stableShortHash(`${resolvedUrl}::${title}`)}`,
          title,
          company,
          location,
          salary,
          description: stripHtml(String(item.description || `${title} at ${company}`)).substring(0, 12000),
          url: resolvedUrl,
          source: 'Company Career Page',
          postedAt: item.datePosted ? String(item.datePosted) : null,
          validThrough: item.validThrough ? String(item.validThrough) : null,
        });
      }
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }

  return jobs;
}

export function extractNextDataJobPostings(
  html: string,
  baseUrl: string,
  fallbackCompany?: string
): ScrapedCareerJob[] {
  const jobs: ScrapedCareerJob[] = [];
  const companyFallback = fallbackCompany || inferCompanyFromUrl(baseUrl);
  const nextMatch = html.match(
    /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!nextMatch || !nextMatch[1]) return jobs;

  try {
    const parsed: unknown = JSON.parse(nextMatch[1]);
    const candidates: Array<Record<string, any>> = [];
    const collect = (node: unknown, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 7 || candidates.length >= 25) return;
      if (Array.isArray(node)) {
        for (const item of node) collect(item, depth + 1);
        return;
      }
      const obj = node as Record<string, any>;
      const title = obj.title || obj.jobTitle || obj.position || obj.name;
      const urlField = obj.applyUrl || obj.jobUrl || obj.hostedUrl || obj.absolute_url || obj.url || obj.slug;
      const hasJobSignals =
        typeof title === 'string' &&
        title.length >= 4 &&
        title.length <= 120 &&
        (typeof obj.location === 'string' ||
          typeof obj.locationName === 'string' ||
          typeof obj.department === 'string' ||
          typeof obj.team === 'string' ||
          typeof obj.applyUrl === 'string' ||
          typeof obj.jobUrl === 'string');

      if (hasJobSignals && urlField) {
        candidates.push(obj);
        return;
      }
      for (const val of Object.values(obj)) {
        if (val && typeof val === 'object') collect(val, depth + 1);
      }
    };
    collect(parsed);

    for (const item of candidates.slice(0, 15)) {
      const title = String(item.title || item.jobTitle || item.position || item.name || '').trim();
      if (!title) continue;
      const rawUrl = String(
        item.applyUrl || item.jobUrl || item.hostedUrl || item.absolute_url || item.url || item.slug || ''
      ).trim();
      let resolvedUrl = baseUrl;
      if (rawUrl) {
        try {
          resolvedUrl = new URL(rawUrl, baseUrl).toString();
        } catch {
          resolvedUrl = baseUrl;
        }
      }
      const location = String(
        item.location?.name || item.locationName || item.location || item.city || 'Remote / Hybrid'
      ).trim();
      const desc = stripHtml(
        String(
          item.description ||
            item.descriptionPlain ||
            item.summary ||
            `${title} (${item.department || item.team || 'Product & Growth'}) at ${companyFallback} — ${location}`
        )
      ).substring(0, 12000);

      const rawPosted = item.datePosted || item.postedAt || item.publishedAt || item.createdAt || null;
      jobs.push({
        id: `career_${stableShortHash(`${resolvedUrl}::${title}`)}`,
        title,
        company: companyFallback,
        location,
        salary: 'Direct Career Page',
        description: desc,
        url: resolvedUrl,
        source: 'Company Career Page',
        postedAt: rawPosted ? String(rawPosted) : null,
        validThrough: item.validThrough ? String(item.validThrough) : null,
      });
    }
  } catch {
    // Ignore non-JSON or unexpected __NEXT_DATA__ structures
  }

  return jobs;
}

export function extractCareerPageAnchors(
  html: string,
  baseUrl: string,
  fallbackCompany?: string
): ScrapedCareerJob[] {
  const jobs: ScrapedCareerJob[] = [];
  const seenUrls = new Set<string>();
  const company = fallbackCompany || inferCompanyFromUrl(baseUrl);
  const anchorRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(anchorRegex)) {
    const rawHref = (match[1] || '').trim();
    const label = stripHtml(match[2] || '').trim();
    if (!rawHref || !label || label.length < 6 || label.length > 110) continue;
    if (/^(view all|see all|learn more|read more|home|about|login|sign in|privacy|terms|apply now)$/i.test(label)) {
      continue;
    }

    let absUrl = '';
    try {
      absUrl = new URL(rawHref, baseUrl).toString();
    } catch {
      continue;
    }

    if (!/^https?:\/\//i.test(absUrl)) continue;
    const isJobPath = /\/(job|jobs|career|careers|opening|openings|position|positions|role|roles)\/[^/?#]+/i.test(
      absUrl
    );
    const hasRoleWords = /\b(manager|engineer|developer|analyst|designer|associate|lead|intern|specialist|scientist|architect|product|marketing|growth|founder)\b/i.test(
      label
    );

    if (!isJobPath || !hasRoleWords || seenUrls.has(absUrl)) continue;
    seenUrls.add(absUrl);

    const matchIdx = match.index ?? 0;
    const contextSnippet = stripHtml(
      html.slice(Math.max(0, matchIdx - 180), Math.min(html.length, matchIdx + match[0].length + 220))
    );
    const cityMatch = contextSnippet.match(
      /\b(Hyderabad|Telangana|Bengaluru|Bangalore|Mumbai|Delhi|NCR|Gurugram|Gurgaon|Noida|Pune|Chennai|India|Remote(?:\s*\/\s*Hybrid)?|Hybrid)\b/i
    );
    const inferredLocation = cityMatch ? cityMatch[1] : 'Direct Career Portal';

    jobs.push({
      id: `career_${stableShortHash(absUrl)}`,
      title: label,
      company,
      location: inferredLocation,
      salary: 'Direct Career Page',
      description: `${label} opening listed on ${company} official careers page (${inferredLocation} · ${absUrl}).`,
      url: absUrl,
      source: 'Company Career Page',
    });

    if (jobs.length >= 12) break;
  }

  return jobs;
}

function scoreBoardPostingPriority(title: string, location: string, department = ''): number {
  const loc = String(location || '').toLowerCase();
  const t = `${title} ${department}`.toLowerCase();
  let score = 0;
  if (/\b(hyderabad|telangana|secunderabad)\b/.test(loc)) score += 50;
  else if (/\b(india|bengaluru|bangalore|mumbai|pune|gurgaon|gurugram|noida|chennai|delhi)\b/.test(loc))
    score += 30;
  else if (/\b(remote|worldwide|anywhere|global|distributed)\b/.test(loc)) score += 20;

  if (/\b(associate product|apm|product marketing|pmm|growth|founder|product analyst|product manager|marketing)\b/.test(t))
    score += 25;
  if (!/\b(senior|sr\.?|staff|principal|director|vp|head of)\b/.test(t)) score += 10;
  return score;
}

export async function fetchWorkableBoards(boards: string[]): Promise<CareerFetchResult> {
  const results: ScrapedCareerJob[] = [];
  const failedBoards: string[] = [];
  const activeBoards = boards.slice(0, MAX_BOARDS_PER_SOURCE);
  const truncatedBoards = Math.max(0, boards.length - activeBoards.length);

  await Promise.all(
    activeBoards.map(async (board) => {
      try {
        const res = await fetch(
          `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(board)}`,
          { signal: AbortSignal.timeout(6500) }
        );
        if (!res.ok) {
          failedBoards.push(`${board} (${res.status})`);
          return;
        }
        const data = await res.json();
        const companyName = String(data.name || slugToTitleCase(board));
        const allJobs = Array.isArray(data.jobs) ? data.jobs : [];
        const rawList = [...allJobs]
          .sort((a: any, b: any) => {
            const locA = [a.city, a.country, a.telecommuting ? 'Remote' : ''].filter(Boolean).join(', ');
            const locB = [b.city, b.country, b.telecommuting ? 'Remote' : ''].filter(Boolean).join(', ');
            return (
              scoreBoardPostingPriority(b.title || '', locB, b.department || '') -
              scoreBoardPostingPriority(a.title || '', locA, a.department || '')
            );
          })
          .slice(0, 10);
        await Promise.all(
          rawList.map(async (job: any) => {
            const loc =
              [job.city, job.country].filter(Boolean).join(', ') ||
              (job.telecommuting ? 'Remote' : 'Flexible');
            const shortcode = job.shortcode || job.id;
            const applyUrl =
              job.url ||
              job.application_url ||
              `https://apply.workable.com/${encodeURIComponent(board)}/j/${shortcode}/`;

            let fullDesc = '';
            if (shortcode) {
              try {
                const detailRes = await fetch(
                  `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(board)}/jobs/${encodeURIComponent(String(shortcode))}`,
                  { signal: AbortSignal.timeout(4500) }
                );
                if (detailRes.ok) {
                  const detail = await detailRes.json();
                  fullDesc = stripHtml(
                    [detail.description, detail.requirements, detail.benefits]
                      .filter(Boolean)
                      .join(' ')
                  );
                }
              } catch {
                // Keep widget summary fallback
              }
            }

            results.push({
              id: `workable_${board}_${shortcode}`,
              title: String(job.title || ''),
              company: companyName,
              location: loc,
              salary: 'Direct ATS Band',
              description: (
                fullDesc ||
                stripHtml(
                  `${job.title} (${job.department || 'General'}) at ${companyName}. ${
                    job.telecommuting ? 'Remote eligible.' : ''
                  }`
                )
              ).substring(0, 12000),
              url: String(applyUrl),
              source: 'Workable',
              postedAt: job.published_on || job.created_at ? String(job.published_on || job.created_at) : null,
            });
          })
        );
      } catch (err) {
        failedBoards.push(`${board} (${(err as Error).message.slice(0, 24)})`);
      }
    })
  );

  return { jobs: results, failedBoards, truncatedBoards };
}

export async function fetchSmartRecruitersBoards(boards: string[]): Promise<CareerFetchResult> {
  const results: ScrapedCareerJob[] = [];
  const failedBoards: string[] = [];
  const activeBoards = boards.slice(0, MAX_BOARDS_PER_SOURCE);
  const truncatedBoards = Math.max(0, boards.length - activeBoards.length);

  await Promise.all(
    activeBoards.map(async (board) => {
      try {
        const res = await fetch(
          `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings?limit=35`,
          { signal: AbortSignal.timeout(6500) }
        );
        if (!res.ok) {
          failedBoards.push(`${board} (${res.status})`);
          return;
        }
        const data = await res.json();
        const allPostings = Array.isArray(data.content) ? data.content : [];
        const rawList = [...allPostings]
          .sort((a: any, b: any) => {
            const locA = [a.location?.city, a.location?.country, a.location?.remote ? 'Remote' : '']
              .filter(Boolean)
              .join(', ');
            const locB = [b.location?.city, b.location?.country, b.location?.remote ? 'Remote' : '']
              .filter(Boolean)
              .join(', ');
            return (
              scoreBoardPostingPriority(b.name || '', locB, b.department?.label || '') -
              scoreBoardPostingPriority(a.name || '', locA, a.department?.label || '')
            );
          })
          .slice(0, 10);
        await Promise.all(
          rawList.map(async (job: any) => {
            const companyName = String(job.company?.name || slugToTitleCase(board));
            const loc =
              [job.location?.city, job.location?.country].filter(Boolean).join(', ') ||
              (job.location?.remote ? 'Remote' : 'Hybrid / On-site');
            const companyIdentifier = job.company?.identifier || board;
            const applyUrl = `https://jobs.smartrecruiters.com/${encodeURIComponent(
              companyIdentifier
            )}/${job.id}`;

            let fullDesc = '';
            try {
              const detailRes = await fetch(
                `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyIdentifier)}/postings/${encodeURIComponent(String(job.id))}`,
                { signal: AbortSignal.timeout(4500) }
              );
              if (detailRes.ok) {
                const detail = await detailRes.json();
                const sections = detail?.jobAd?.sections || {};
                fullDesc = stripHtml(
                  [
                    sections.companyDescription?.text,
                    sections.jobDescription?.text,
                    sections.qualifications?.text,
                    sections.additionalInformation?.text,
                  ]
                    .filter(Boolean)
                    .join(' ')
                );
              }
            } catch {
              // Keep metadata fallback
            }

            results.push({
              id: `smartrecruiters_${board}_${job.id}`,
              title: String(job.name || ''),
              company: companyName,
              location: loc,
              salary: 'Direct ATS Band',
              description: (
                fullDesc ||
                `${job.name} in ${job.department?.label || 'Product & Tech'} at ${companyName}. Location: ${loc}.`
              ).substring(0, 12000),
              url: applyUrl,
              source: 'SmartRecruiters',
              postedAt: job.releasedDate ? String(job.releasedDate) : null,
            });
          })
        );
      } catch (err) {
        failedBoards.push(`${board} (${(err as Error).message.slice(0, 24)})`);
      }
    })
  );

  return { jobs: results, failedBoards, truncatedBoards };
}

export async function fetchRecruiteeBoards(boards: string[]): Promise<CareerFetchResult> {
  const results: ScrapedCareerJob[] = [];
  const failedBoards: string[] = [];
  const activeBoards = boards.slice(0, MAX_BOARDS_PER_SOURCE);
  const truncatedBoards = Math.max(0, boards.length - activeBoards.length);

  await Promise.all(
    activeBoards.map(async (board) => {
      try {
        const cleanSlug = board.replace(/[^a-z0-9-]/gi, '').toLowerCase();
        if (!cleanSlug) return;
        const res = await fetch(`https://${cleanSlug}.recruitee.com/api/offers`, {
          signal: AbortSignal.timeout(6500),
        });
        if (!res.ok) {
          failedBoards.push(`${cleanSlug} (${res.status})`);
          return;
        }
        const data = await res.json();
        const allOffers = Array.isArray(data.offers) ? data.offers : [];
        const sortedOffers = [...allOffers]
          .sort((a: any, b: any) => {
            const locA = a.location || (a.remote ? 'Remote' : 'Hybrid');
            const locB = b.location || (b.remote ? 'Remote' : 'Hybrid');
            return (
              scoreBoardPostingPriority(b.title || '', String(locB), b.department || '') -
              scoreBoardPostingPriority(a.title || '', String(locA), a.department || '')
            );
          })
          .slice(0, 10);
        for (const job of sortedOffers) {
          const companyName = String(job.company_name || slugToTitleCase(cleanSlug));
          const loc = job.location || (job.remote ? 'Remote' : 'Hybrid');
          const applyUrl =
            job.careers_url ||
            job.careers_apply_url ||
            `https://${cleanSlug}.recruitee.com/o/${job.slug || job.id}`;
          results.push({
            id: `recruitee_${cleanSlug}_${job.id}`,
            title: String(job.title || ''),
            company: companyName,
            location: String(loc),
            salary: job.min_salary
              ? `${job.salary_currency || ''} ${job.min_salary}${
                  job.max_salary ? ` - ${job.max_salary}` : ''
                }`.trim()
              : 'Direct ATS Band',
            description: stripHtml(
              [job.description, job.requirements].filter(Boolean).join(' ') ||
                `${job.title} at ${companyName}`
            ).substring(0, 12000),
            url: String(applyUrl),
            source: 'Recruitee',
            postedAt: job.published_at || job.created_at ? String(job.published_at || job.created_at) : null,
          });
        }
      } catch (err) {
        failedBoards.push(`${board} (${(err as Error).message.slice(0, 24)})`);
      }
    })
  );

  return { jobs: results, failedBoards, truncatedBoards };
}

export function extractWorkdayCxsJobs(
  data: any,
  origin: string,
  tenant: string,
  site: string,
  companyName: string
): ScrapedCareerJob[] {
  const postings = Array.isArray(data?.jobPostings) ? data.jobPostings : [];
  if (postings.length === 0) return [];

  const sorted = [...postings]
    .sort(
      (a: any, b: any) =>
        scoreBoardPostingPriority(String(b.title || ''), String(b.locationsText || '')) -
        scoreBoardPostingPriority(String(a.title || ''), String(a.locationsText || ''))
    )
    .slice(0, 12);

  return sorted
    .filter((item: any) => item?.title && item?.externalPath)
    .map((item: any) => {
      const extPath = String(item.externalPath).startsWith('/')
        ? String(item.externalPath)
        : `/${String(item.externalPath)}`;
      const applyUrl = `${origin}/${encodeURIComponent(site)}${extPath}`;
      const postedOn = item.postedOn ? `Posted: ${String(item.postedOn)}. ` : '';
      const bulletFields = Array.isArray(item.bulletFields) ? item.bulletFields.join(' · ') : '';
      const loc = String(item.locationsText || 'Hyderabad / India').trim();
      return {
        id: `workday_${tenant}_${stableShortHash(`${tenant}::${site}::${extPath}`)}`,
        title: String(item.title).trim(),
        company: companyName,
        location: loc,
        salary: 'Direct Workday ATS',
        description: `${String(item.title).trim()} at ${companyName} (${loc}). ${postedOn}${bulletFields}`.trim(),
        url: applyUrl,
        source: 'Workday ATS',
        postedAt: item.postedOn ? String(item.postedOn) : null,
      };
    });
}

export async function fetchWorkdayBoards(
  boards: Array<string | WorkdayBoardTarget>,
  options?: { searchText?: string; maxBoards?: number }
): Promise<CareerFetchResult> {
  const results: ScrapedCareerJob[] = [];
  const failedBoards: string[] = [];
  const parsedTargets: WorkdayBoardTarget[] = [];
  const seenTargets = new Set<string>();

  for (const raw of boards || []) {
    const parsed = parseWorkdayBoardTarget(raw);
    if (!parsed) continue;
    const key = `${parsed.tenant}::${parsed.site}`;
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    parsedTargets.push(parsed);
  }

  const maxBoards = options?.maxBoards ?? MAX_BOARDS_PER_SOURCE;
  const activeTargets = parsedTargets.slice(0, maxBoards);
  const truncatedBoards = Math.max(0, parsedTargets.length - activeTargets.length);

  await Promise.all(
    activeTargets.map(async (target) => {
      const host = target.host || 'wd5';
      const origin = `https://${target.tenant}.${host}.myworkdayjobs.com`;
      const endpoint = `${origin}/wday/cxs/${encodeURIComponent(target.tenant)}/${encodeURIComponent(
        target.site
      )}/jobs`;
      const companyName = target.company || slugToTitleCase(target.tenant);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Origin: origin,
            Referer: `${origin}/${target.site}`,
            'User-Agent': 'KaisifOS-CareerCrawler/1.0 (+https://github.com)',
          },
          body: JSON.stringify({
            appliedFacets: {},
            limit: 20,
            offset: 0,
            searchText: options?.searchText || '',
          }),
          signal: AbortSignal.timeout(7000),
        });

        if (!res.ok) {
          failedBoards.push(`${target.tenant} (${res.status})`);
          return;
        }

        const data = await res.json();
        const jobs = extractWorkdayCxsJobs(data, origin, target.tenant, target.site, companyName);
        if (jobs.length === 0) return;

        // Fetch full job descriptions for the top 5 priority postings per Workday board
        const topForDetail = jobs.slice(0, 5);
        await Promise.all(
          topForDetail.map(async (job) => {
            try {
              const escapedOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const escapedSite = encodeURIComponent(target.site).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const jobPathMatch = job.url.match(
                new RegExp(`^${escapedOrigin}/${escapedSite}(/.+)$`)
              );
              const extPath = jobPathMatch?.[1];
              if (!extPath) return;
              const detailUrl = `${origin}/wday/cxs/${encodeURIComponent(
                target.tenant
              )}/${encodeURIComponent(target.site)}${extPath}`;
              const dRes = await fetch(detailUrl, {
                headers: {
                  Accept: 'application/json',
                  'User-Agent': 'KaisifOS-CareerCrawler/1.0 (+https://github.com)',
                },
                signal: AbortSignal.timeout(4500),
              });
              if (!dRes.ok) return;
              const dJson = await dRes.json();
              const info = dJson?.jobPostingInfo;
              if (info?.jobDescription) {
                const fullDesc = stripHtml(String(info.jobDescription));
                if (fullDesc.length >= 20) {
                  job.description = (
                    fullDesc.length > job.description.length
                      ? fullDesc
                      : `${job.description} ${fullDesc}`
                  ).substring(0, 12000);
                }
              }
              if (info?.location) {
                job.location = String(info.location).trim() || job.location;
              }
              if (info?.startDate) {
                job.postedAt = String(info.startDate);
              }
            } catch {
              // Keep summary listing on detail fetch timeout
            }
          })
        );

        results.push(...jobs);
      } catch (err) {
        failedBoards.push(`${target.tenant} (${(err as Error).message.slice(0, 24)})`);
      }
    })
  );

  return { jobs: results, failedBoards, truncatedBoards };
}

export function extractKekaOrDarwinboxJobs(
  html: string,
  baseUrl: string,
  fallbackCompany?: string
): ScrapedCareerJob[] {
  const jobs: ScrapedCareerJob[] = [];
  const seen = new Set<string>();
  const company = fallbackCompany || inferCompanyFromUrl(baseUrl);
  const isKeka = /kekacdn|keka\.com|keka-jobs/i.test(html) || /keka/i.test(baseUrl);
  const isDarwinbox = /darwinbox|darwinboxcdn/i.test(html) || /darwinbox/i.test(baseUrl);
  if (!isKeka && !isDarwinbox) return jobs;

  // 1. Embedded JSON blocks inside script tags or API payloads
  const jsonPatterns = [
    /"title"\s*:\s*"([^"]{4,110})"[^}]{0,400}?"(?:jobUrl|applyUrl|url|slug|id)"\s*:\s*"?([a-zA-Z0-9/._?=&:-]{2,200})"?/gi,
    /"jobTitle"\s*:\s*"([^"]{4,110})"[^}]{0,400}?"(?:jobId|url|slug|id)"\s*:\s*"?([a-zA-Z0-9/._?=&:-]{2,200})"?/gi,
  ];
  for (const regex of jsonPatterns) {
    for (const match of html.matchAll(regex)) {
      const title = stripHtml(match[1] || '').trim();
      const ref = (match[2] || '').trim();
      if (!title || title.length < 4) continue;
      if (/\b(home|about|contact|privacy|terms|careers)\b/i.test(title)) continue;
      const windowSlice = html.slice(Math.max(0, (match.index ?? 0) - 120), (match.index ?? 0) + 520);
      const locMatch = windowSlice.match(/"(?:location|city|locationName)"\s*:\s*"([^"]{2,60})"/i);
      const loc = locMatch?.[1]?.trim() || 'Hyderabad / India';
      let url = baseUrl;
      if (/^https?:\/\//i.test(ref)) {
        url = ref;
      } else if (ref.startsWith('/')) {
        try {
          url = new URL(ref, baseUrl).toString();
        } catch {
          url = baseUrl;
        }
      } else {
        url = `${baseUrl.replace(/\/$/, '')}#job=${encodeURIComponent(ref)}`;
      }
      const key = `${title.toLowerCase()}::${url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      jobs.push({
        id: `career_${stableShortHash(`${url}::${title}`)}`,
        title,
        company,
        location: loc,
        salary: isDarwinbox ? 'Darwinbox Portal' : 'Keka Portal',
        description: `${title} opening on ${company} ${isDarwinbox ? 'Darwinbox' : 'Keka'} careers portal (${loc}).`,
        url,
        source: 'Company Career Page',
      });
      if (jobs.length >= 15) return jobs;
    }
  }

  // 2. Keka / Darwinbox portal links (`*.keka.com/careers/jobdetails/...` or `*.darwinbox.in/ms/candidate/careers/...`)
  const portalAnchorRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(portalAnchorRegex)) {
    const href = (match[1] || '').trim();
    const label = stripHtml(match[2] || '').replace(/\s+/g, ' ').trim();
    if (!label || label.length < 5 || label.length > 110) continue;
    if (!/(jobdetails|candidate\/careers|openings|requisition|jobs\/view)/i.test(href)) continue;
    let absUrl = baseUrl;
    try {
      absUrl = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    const key = `${label.toLowerCase()}::${absUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const snippet = stripHtml(
      html.slice(Math.max(0, (match.index ?? 0) - 160), (match.index ?? 0) + 320)
    );
    const cityMatch = snippet.match(
      /\b(Hyderabad|Telangana|Bengaluru|Bangalore|Mumbai|Pune|Chennai|Noida|Gurugram|India|Remote|Hybrid)\b/i
    );
    jobs.push({
      id: `career_${stableShortHash(absUrl)}`,
      title: label,
      company,
      location: cityMatch ? cityMatch[1] : 'Hyderabad / India',
      salary: isDarwinbox ? 'Darwinbox Portal' : 'Keka Portal',
      description: `${label} opening listed on ${company} official portal (${absUrl}).`,
      url: absUrl,
      source: 'Company Career Page',
    });
    if (jobs.length >= 15) break;
  }

  return jobs;
}

const MAX_PUBLIC_FETCH_BYTES = 2 * 1024 * 1024; // 2 MB cap prevents memory DoS

async function readTextCapped(res: Response, maxBytes = MAX_PUBLIC_FETCH_BYTES): Promise<string> {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    return text.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - total;
        if (remaining <= 0) {
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value.byteLength > remaining ? value.slice(0, remaining) : value);
        total += Math.min(value.byteLength, remaining);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

/**
 * Fetches a public URL using manual redirect handling so every HTTP 3xx redirect target
 * is re-validated against SSRF rules (prevents 302-to-metadata/loopback bypasses).
 */
export async function safePublicFetch(
  rawUrl: string,
  options?: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxRedirects?: number;
    maxBytes?: number;
  }
): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  text: string;
  error?: string;
}> {
  const maxRedirects = options?.maxRedirects ?? 3;
  const timeoutMs = options?.timeoutMs ?? 7000;
  const maxBytes = options?.maxBytes ?? MAX_PUBLIC_FETCH_BYTES;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = validateSafePublicUrl(currentUrl, { allowLocalDev: false });
    if (!check.ok || !check.url) {
      return {
        ok: false,
        status: 0,
        finalUrl: currentUrl,
        contentType: '',
        text: '',
        error: check.reason || 'Blocked unsafe URL',
      };
    }

    const res = await fetch(check.url.toString(), {
      headers: options?.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const status = typeof res.status === 'number' ? res.status : res.ok ? 200 : 500;

    if (status >= 300 && status < 400) {
      const location = res.headers?.get?.('location') || null;
      if (!location) {
        return {
          ok: false,
          status,
          finalUrl: check.url.toString(),
          contentType: '',
          text: '',
          error: `Redirect (${status}) missing Location header`,
        };
      }
      if (hop === maxRedirects) {
        return {
          ok: false,
          status,
          finalUrl: check.url.toString(),
          contentType: '',
          text: '',
          error: 'Too many redirects',
        };
      }
      try {
        currentUrl = new URL(location, check.url).toString();
      } catch {
        return {
          ok: false,
          status,
          finalUrl: check.url.toString(),
          contentType: '',
          text: '',
          error: 'Malformed redirect target',
        };
      }
      continue;
    }

    const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
    if (!res.ok) {
      return {
        ok: false,
        status,
        finalUrl: check.url.toString(),
        contentType,
        text: '',
        error: `HTTP ${status}`,
      };
    }

    const text = await readTextCapped(res, maxBytes);
    return {
      ok: true,
      status,
      finalUrl: check.url.toString(),
      contentType,
      text,
    };
  }

  return {
    ok: false,
    status: 0,
    finalUrl: currentUrl,
    contentType: '',
    text: '',
    error: 'Redirect loop terminated',
  };
}

export async function fetchCompanyCareerPages(careerUrls: string[]): Promise<CareerFetchResult> {
  const results: ScrapedCareerJob[] = [];
  const failedBoards: string[] = [];
  const activeUrls = careerUrls.slice(0, 12);
  const truncatedBoards = Math.max(0, careerUrls.length - activeUrls.length);

  await Promise.all(
    activeUrls.map(async (rawUrl) => {
      const check = validateSafePublicUrl(rawUrl, { allowLocalDev: false });
      if (!check.ok || !check.url) {
        failedBoards.push(`${rawUrl} (${check.reason || 'blocked'})`);
        return;
      }

      try {
        const fetched = await safePublicFetch(check.url.toString(), {
          headers: {
            'User-Agent': 'KaisifOS-CareerCrawler/1.0 (+https://github.com)',
            Accept: 'text/html,application/xhtml+xml',
          },
          timeoutMs: 7000,
          maxRedirects: 3,
        });
        if (!fetched.ok) {
          failedBoards.push(`${check.url.hostname} (${fetched.error || fetched.status})`);
          return;
        }
        const html = fetched.text;
        const resolvedUrl = fetched.finalUrl;
        const companyName = inferCompanyFromUrl(resolvedUrl);

        const ldJobs = extractJsonLdJobPostings(html, resolvedUrl, companyName);
        if (ldJobs.length > 0) {
          results.push(...ldJobs);
          return;
        }

        const nextDataJobs = extractNextDataJobPostings(html, resolvedUrl, companyName);
        if (nextDataJobs.length > 0) {
          results.push(...nextDataJobs);
          return;
        }

        const kdJobs = extractKekaOrDarwinboxJobs(html, resolvedUrl, companyName);
        if (kdJobs.length > 0) {
          results.push(...kdJobs);
          return;
        }

        const embedded = detectEmbeddedAtsBoards(html);
        if (embedded.workable.length > 0) {
          const wkRes = await fetchWorkableBoards(embedded.workable.slice(0, 2));
          results.push(...wkRes.jobs);
        }
        if (embedded.recruitee.length > 0) {
          const rcRes = await fetchRecruiteeBoards(embedded.recruitee.slice(0, 2));
          results.push(...rcRes.jobs);
        }
        if (embedded.workday.length > 0) {
          const wdRes = await fetchWorkdayBoards(embedded.workday.slice(0, 2), { maxBoards: 2 });
          results.push(...wdRes.jobs);
        }

        const anchorJobs = extractCareerPageAnchors(html, resolvedUrl, companyName);
        if (anchorJobs.length > 0) {
          results.push(...anchorJobs);
        }
      } catch (err) {
        failedBoards.push(`${check.url.hostname} (${(err as Error).message.slice(0, 24)})`);
      }
    })
  );

  return { jobs: results, failedBoards, truncatedBoards };
}

/**
 * Enriches candidate jobs that only carry short stub descriptions (e.g. career anchors or feed summaries)
 * by fetching their SSRF-validated public apply/detail page HTML and extracting Schema.org JSON-LD or main text.
 */
export async function enrichThinJobDescriptions<
  T extends { description: string; url: string; company: string; title?: string; location?: string; salary?: string }
>(
  jobs: T[],
  maxFetches = 14
): Promise<T[]> {
  const { extractJdClauses } = await import('./jd-extractor');
  const isVagueLocation = (loc?: string) =>
    !loc ||
    /^(?:not specified|direct career portal|direct ats|flexible|remote\s*\/\s*hybrid|hybrid\s*\/\s*on-?site|india\s*\/\s*remote|remote\s*\/\s*global|hyderabad\s*\/\s*india)$/i.test(
      loc.trim()
    );
  const isVagueSalary = (sal?: string) =>
    !sal ||
    /^(?:not listed|not specified|direct ats band|direct career page|direct workday ats|competitive|standard|alert feed|keka portal|darwinbox portal)$/i.test(
      sal.trim()
    );

  const backfillFromJd = (job: T) => {
    const clauses = extractJdClauses({
      title: job.title || '',
      location: job.location || '',
      salary: job.salary || '',
      description: job.description || '',
    });
    if (
      clauses.verifiedLocation &&
      clauses.verifiedLocation !== 'Unspecified' &&
      (isVagueLocation(job.location) || clauses.locationMismatch)
    ) {
      job.location = clauses.verifiedLocation;
    }
    if (
      clauses.verifiedSalary &&
      clauses.verifiedSalary !== 'Not disclosed in JD' &&
      isVagueSalary(job.salary)
    ) {
      job.salary = clauses.verifiedSalary;
    }
  };

  let remaining = maxFetches;
  await Promise.all(
    jobs.map(async (job) => {
      if ((job.description || '').trim().length >= 260) {
        backfillFromJd(job);
        return;
      }
      if (remaining <= 0) return;
      const check = validateSafePublicUrl(job.url, { allowLocalDev: false });
      if (!check.ok || !check.url) return;
      remaining -= 1;

      try {
        const fetched = await safePublicFetch(check.url.toString(), {
          headers: {
            'User-Agent': 'KaisifOS-CareerCrawler/1.0 (+https://github.com)',
            Accept: 'text/html,application/xhtml+xml',
          },
          timeoutMs: 5500,
          maxRedirects: 3,
        });
        if (!fetched.ok) return;
        if (fetched.contentType.includes('json')) {
          let jData: Record<string, unknown> | null = null;
          try {
            jData = JSON.parse(fetched.text);
          } catch {
            jData = null;
          }
          const candidateDesc = decodeAndStripHtml(
            String(
              jData?.descriptionPlain ||
                jData?.descriptionHtml ||
                jData?.description ||
                jData?.content ||
                ''
            )
          );
          if (candidateDesc.length > job.description.length) {
            job.description = candidateDesc.substring(0, 12000);
          }
          backfillFromJd(job);
          return;
        }
        const html = fetched.text;
        const ld = extractJsonLdJobPostings(html, fetched.finalUrl, job.company);
        if (ld.length > 0) {
          if (ld[0].description.length > job.description.length) {
            job.description = ld[0].description.substring(0, 12000);
          }
          if (isVagueLocation(job.location) && ld[0].location && !isVagueLocation(ld[0].location)) {
            job.location = ld[0].location;
          }
          if (isVagueSalary(job.salary) && ld[0].salary && !isVagueSalary(ld[0].salary)) {
            job.salary = ld[0].salary;
          }
          backfillFromJd(job);
          return;
        }
        const mainMatch = html.match(/<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i);
        const extracted = decodeAndStripHtml(mainMatch ? mainMatch[1] : html);
        if (extracted.length > job.description.length) {
          job.description = extracted.substring(0, 12000);
        }
        backfillFromJd(job);
      } catch {
        // Keep existing stub silently
      }
    })
  );
  return jobs;
}

