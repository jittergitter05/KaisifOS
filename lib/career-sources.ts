import {
  detectEmbeddedAtsBoards,
  extractCareerPageAnchors,
  extractJsonLdJobPostings,
  extractKekaOrDarwinboxJobs,
  extractNextDataJobPostings,
  fetchKekaEmbedApiJobs,
  fetchRecruiteeBoards,
  fetchSmartRecruitersBoards,
  fetchWorkableBoards,
  fetchWorkdayBoards,
  safePublicFetch,
  scoreBoardPostingPriority,
  type ScrapedCareerJob,
} from './career-scraper';
import { decodeAndStripHtml } from './eligibility';
import {
  deleteNeonCareerSource,
  isNeonPostgresConfigured,
  listNeonCareerSources,
  updateNeonCareerSourceHealth,
  upsertNeonCareerSource,
} from './neon-db.js';
import { parseWorkdayBoardTarget } from './profile-presets';
import { readRuntimeJsonFile, writeRuntimeJsonFile } from './sheets';
import { validateSafePublicUrl } from './utils';

export type CareerAdapterType =
  | 'auto'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workday'
  | 'workable'
  | 'smartrecruiters'
  | 'recruitee'
  | 'keka_darwinbox'
  | 'json_ld'
  | 'sitemap'
  | 'career_page';

export interface CareerSourceRecord {
  id: string;
  company_name: string;
  career_url: string;
  adapter_type: CareerAdapterType | string;
  adapter_config: Record<string, unknown>;
  category_tag: string;
  enabled: boolean;
  last_checked_at: string | null;
  last_status: string;
  last_job_count: number;
  last_error: string;
}

export interface CareerProbeResult {
  ok: boolean;
  company_name: string;
  career_url: string;
  adapter_type: CareerAdapterType;
  adapter_config: Record<string, unknown>;
  jobs_found: number;
  sample_roles: Array<{ title: string; location: string; url: string }>;
  latency_ms: number;
  error?: string;
}

export interface CuratedCareerPack {
  id: string;
  name: string;
  description: string;
  sources: Array<{
    company_name: string;
    career_url: string;
    adapter_type: CareerAdapterType;
    adapter_config?: Record<string, unknown>;
    category_tag: string;
  }>;
}

export const CURATED_CAREER_PACKS: CuratedCareerPack[] = [
  {
    id: 'hyderabad_product',
    name: 'Hyderabad Product & Tech',
    description: 'High-signal companies actively hiring product, growth & tech roles in Hyderabad.',
    sources: [
      {
        company_name: 'Darwinbox',
        career_url: 'https://www.darwinbox.com/careers',
        adapter_type: 'keka_darwinbox',
        category_tag: 'Hyderabad Tech',
      },
      {
        company_name: 'Keka',
        career_url: 'https://hr.keka.com/careers',
        adapter_type: 'keka_darwinbox',
        category_tag: 'Hyderabad Tech',
      },
      {
        company_name: 'ServiceNow',
        career_url: 'https://servicenow.wd1.myworkdayjobs.com/Careers',
        adapter_type: 'workday',
        adapter_config: { tenant: 'servicenow', host: 'wd1', site: 'Careers' },
        category_tag: 'Hyderabad Tech',
      },
      {
        company_name: 'Salesforce',
        career_url: 'https://salesforce.wd12.myworkdayjobs.com/External_Career_Site',
        adapter_type: 'workday',
        adapter_config: { tenant: 'salesforce', host: 'wd12', site: 'External_Career_Site' },
        category_tag: 'Hyderabad Tech',
      },
      {
        company_name: 'NVIDIA',
        career_url: 'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
        adapter_type: 'workday',
        adapter_config: { tenant: 'nvidia', host: 'wd5', site: 'NVIDIAExternalCareerSite' },
        category_tag: 'Hyderabad Tech',
      },
    ],
  },
  {
    id: 'india_saas',
    name: 'India High-Growth SaaS & Consumer',
    description: 'Direct official boards for top Indian product & fintech companies.',
    sources: [
      {
        company_name: 'Razorpay',
        career_url: 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'razorpaysoftwareprivatelimited' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'Postman',
        career_url: 'https://postman.wd108.myworkdayjobs.com/careers',
        adapter_type: 'workday',
        adapter_config: { tenant: 'postman', host: 'wd108', site: 'careers' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'BrowserStack',
        career_url: 'https://browserstack.wd3.myworkdayjobs.com/External',
        adapter_type: 'workday',
        adapter_config: { tenant: 'browserstack', host: 'wd3', site: 'External' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'Groww',
        career_url: 'https://boards.greenhouse.io/groww',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'groww' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'PhonePe',
        career_url: 'https://jobs.smartrecruiters.com/PhonePe',
        adapter_type: 'smartrecruiters',
        adapter_config: { slug: 'PhonePe' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'CRED',
        career_url: 'https://jobs.lever.co/cred',
        adapter_type: 'lever',
        adapter_config: { slug: 'cred' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'Zepto',
        career_url: 'https://jobs.lever.co/zepto',
        adapter_type: 'lever',
        adapter_config: { slug: 'zepto' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'Meesho',
        career_url: 'https://jobs.lever.co/meesho',
        adapter_type: 'lever',
        adapter_config: { slug: 'meesho' },
        category_tag: 'India SaaS',
      },
    ],
  },
  {
    id: 'global_remote_product',
    name: 'Global Remote Product & AI',
    description: 'Developer-tool and AI teams hiring remote product, growth, and engineering talent.',
    sources: [
      {
        company_name: 'PostHog',
        career_url: 'https://jobs.ashbyhq.com/posthog',
        adapter_type: 'ashby',
        adapter_config: { slug: 'posthog' },
        category_tag: 'Global Remote',
      },
      {
        company_name: 'Linear',
        career_url: 'https://jobs.ashbyhq.com/linear',
        adapter_type: 'ashby',
        adapter_config: { slug: 'linear' },
        category_tag: 'Global Remote',
      },
      {
        company_name: 'Supabase',
        career_url: 'https://jobs.ashbyhq.com/supabase',
        adapter_type: 'ashby',
        adapter_config: { slug: 'supabase' },
        category_tag: 'Global Remote',
      },
      {
        company_name: 'Raycast',
        career_url: 'https://app.ashbyhq.com/raycast',
        adapter_type: 'ashby',
        adapter_config: { slug: 'raycast' },
        category_tag: 'Global Remote',
      },
      {
        company_name: 'Vercel',
        career_url: 'https://boards.greenhouse.io/vercel',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'vercel' },
        category_tag: 'Global Remote',
      },
      {
        company_name: 'Mistral AI',
        career_url: 'https://app.ashbyhq.com/mistral',
        adapter_type: 'ashby',
        adapter_config: { slug: 'mistral' },
        category_tag: 'Global Remote',
      },
    ],
  },
];

function makeSourceId(companyName: string, url: string): string {
  const base = `${companyName}::${url}`
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  let h = 2166136261;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `src_${base || 'company'}_${(h >>> 0).toString(36).slice(0, 6)}`;
}

function inferCompanyNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const parts = parsed.pathname.split('/').filter(Boolean);

    if (host.includes('greenhouse.io') || host.includes('lever.co') || host.includes('ashbyhq.com') || host.includes('workable.com') || host.includes('smartrecruiters.com')) {
      const slug = parts[0] || host.split('.')[0];
      return slug
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    }
    if (host.includes('myworkdayjobs.com') || host.includes('recruitee.com')) {
      const sub = host.split('.')[0];
      return sub.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    }
    const hostParts = host.split('.');
    const core = /^(careers|jobs|apply|hire)$/i.test(hostParts[0]) && hostParts[1] ? hostParts[1] : hostParts[0];
    return core.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return 'Company';
  }
}

export function detectDirectAtsFromUrl(rawUrl: string): {
  adapter_type: CareerAdapterType;
  adapter_config: Record<string, unknown>;
} | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const segments = parsed.pathname.split('/').filter(Boolean);

    if (host.includes('greenhouse.io')) {
      const slug = segments[0] === 'v1' ? segments[2] : segments[0];
      if (slug && !['embed', 'assets'].includes(slug.toLowerCase())) {
        const config: Record<string, unknown> = { slug: slug.toLowerCase() };
        if (host.includes('.eu.')) config.eu = true;
        return { adapter_type: 'greenhouse', adapter_config: config };
      }
    }
    if (host.includes('lever.co')) {
      const slug = segments[0] === 'v0' ? segments[2] : segments[0];
      if (slug) return { adapter_type: 'lever', adapter_config: { slug: slug.toLowerCase() } };
    }
    if (host.includes('ashbyhq.com')) {
      const slug = segments[0];
      if (slug) return { adapter_type: 'ashby', adapter_config: { slug: slug.toLowerCase() } };
    }
    if (host.includes('myworkdayjobs.com')) {
      const wd = parseWorkdayBoardTarget(rawUrl);
      if (wd) {
        return {
          adapter_type: 'workday',
          adapter_config: { tenant: wd.tenant, host: wd.host || 'wd5', site: wd.site },
        };
      }
    }
    if (host.includes('workable.com')) {
      const slug = segments[0];
      if (slug && !['api', 'j'].includes(slug.toLowerCase())) {
        return { adapter_type: 'workable', adapter_config: { slug: slug.toLowerCase() } };
      }
    }
    if (host.includes('smartrecruiters.com')) {
      const slug = segments[0];
      if (slug) return { adapter_type: 'smartrecruiters', adapter_config: { slug } };
    }
    if (host.endsWith('.recruitee.com')) {
      const slug = host.split('.')[0];
      if (slug && slug !== 'www') {
        return { adapter_type: 'recruitee', adapter_config: { slug } };
      }
    }
    if (host.includes('keka.com') || host.includes('darwinbox')) {
      return { adapter_type: 'keka_darwinbox', adapter_config: {} };
    }
  } catch {
    return null;
  }
  return null;
}

interface BoardPriorityOptions {
  preferredCities?: string[];
  targetRoles?: string[];
}

async function fetchGreenhouseSingle(
  slug: string,
  companyHint?: string,
  isEu = false,
  priorityOpts: BoardPriorityOptions = {}
): Promise<ScrapedCareerJob[]> {
  const apiHost = isEu ? 'boards-api.eu.greenhouse.io' : 'boards-api.greenhouse.io';
  let res = await fetch(
    `https://${apiHost}/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
    { signal: AbortSignal.timeout(6500) }
  );
  if (res.status === 404 && !isEu) {
    res = await fetch(
      `https://boards-api.eu.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
      { signal: AbortSignal.timeout(6500) }
    );
  }
  if (!res.ok) {
    throw new Error(
      `Greenhouse HTTP ${res.status} — board "${slug}" not found. Try job-boards.greenhouse.io/<slug> or paste the company's /careers URL.`
    );
  }
  const data = await res.json();
  const list = Array.isArray(data?.jobs) ? data.jobs : [];
  const company = companyHint || slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const prioritized = [...list]
    .sort(
      (a: any, b: any) =>
        scoreBoardPostingPriority(
          b.title || '',
          b.location?.name || '',
          b.departments?.[0]?.name || '',
          priorityOpts.preferredCities || [],
          priorityOpts.targetRoles || []
        ) -
        scoreBoardPostingPriority(
          a.title || '',
          a.location?.name || '',
          a.departments?.[0]?.name || '',
          priorityOpts.preferredCities || [],
          priorityOpts.targetRoles || []
        )
    )
    .slice(0, 40);
  return prioritized.map((j: any) => ({
    id: `gh_${slug}_${j.id}`,
    title: String(j.title || '').trim(),
    company,
    location: String(j.location?.name || 'Remote / Hybrid'),
    salary: 'Not listed',
    description: decodeAndStripHtml(j.content || '').slice(0, 12000),
    url: String(j.absolute_url || `https://job-boards.greenhouse.io/${slug}/jobs/${j.id}`),
    source: `${company} Careers`,
    postedAt: j.first_published || j.updated_at || null,
  }));
}

async function fetchLeverSingle(
  slug: string,
  companyHint?: string,
  priorityOpts: BoardPriorityOptions = {}
): Promise<ScrapedCareerJob[]> {
  const res = await fetch(
    `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
    { signal: AbortSignal.timeout(6500) }
  );
  if (!res.ok) throw new Error(`Lever HTTP ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) return [];
  const company = companyHint || slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const prioritized = [...list]
    .sort(
      (a: any, b: any) =>
        scoreBoardPostingPriority(
          b.text || '',
          b.categories?.location || '',
          b.categories?.department || '',
          priorityOpts.preferredCities || [],
          priorityOpts.targetRoles || []
        ) -
        scoreBoardPostingPriority(
          a.text || '',
          a.categories?.location || '',
          a.categories?.department || '',
          priorityOpts.preferredCities || [],
          priorityOpts.targetRoles || []
        )
    )
    .slice(0, 40);
  return prioritized.map((j: any) => ({
    id: `lever_${slug}_${j.id}`,
    title: String(j.text || '').trim(),
    company,
    location: String(j.categories?.location || 'Remote / Hybrid'),
    salary: 'Not listed',
    description: decodeAndStripHtml(j.descriptionPlain || j.description || '').slice(0, 12000),
    url: String(j.hostedUrl || `https://jobs.lever.co/${slug}/${j.id}`),
    source: `${company} Careers`,
    postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
  }));
}

async function fetchAshbySingle(
  slug: string,
  companyHint?: string,
  priorityOpts: BoardPriorityOptions = {}
): Promise<ScrapedCareerJob[]> {
  const res = await fetch(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`,
    { signal: AbortSignal.timeout(6500) }
  );
  if (!res.ok) throw new Error(`Ashby HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.jobs) ? data.jobs : [];
  const company = companyHint || slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const prioritized = [...list]
    .sort(
      (a: any, b: any) =>
        scoreBoardPostingPriority(
          b.title || '',
          b.location || '',
          b.department || '',
          priorityOpts.preferredCities || [],
          priorityOpts.targetRoles || []
        ) -
        scoreBoardPostingPriority(
          a.title || '',
          a.location || '',
          a.department || '',
          priorityOpts.preferredCities || [],
          priorityOpts.targetRoles || []
        )
    )
    .slice(0, 40);
  return prioritized.map((j: any) => ({
    id: `ashby_${slug}_${j.id}`,
    title: String(j.title || '').trim(),
    company,
    location: String(j.location || (j.isRemote ? 'Remote' : 'Hybrid')),
    salary: String(j.compensation?.compensationTierSummary || 'Not listed'),
    description: decodeAndStripHtml(j.descriptionPlain || j.descriptionHtml || '').slice(0, 12000),
    url: String(j.jobUrl || j.applyUrl || `https://jobs.ashbyhq.com/${slug}/${j.id}`),
    source: `${company} Careers`,
    postedAt: j.publishedAt || j.publishedDate || null,
  }));
}

/**
 * Discovers job URLs from a company's /sitemap.xml when HTML pages are client-rendered SPAs.
 */
async function extractSitemapJobPostings(
  originUrl: string,
  companyName: string
): Promise<ScrapedCareerJob[]> {
  try {
    const parsed = new URL(originUrl);
    const sitemapUrl = `${parsed.origin}/sitemap.xml`;
    const res = await safePublicFetch(sitemapUrl, {
      headers: {
        'User-Agent': 'KaisifOS-CareerCrawler/2.0',
        Accept: 'application/xml,text/xml,*/*',
      },
      timeoutMs: 5000,
      maxBytes: 1024 * 1024,
    });
    if (!res.ok || !res.text) return [];

    const locs = [...res.text.matchAll(/<loc>\s*(https?:\/\/[^<\s]+)\s*<\/loc>/gi)]
      .map((m) => m[1].trim())
      .filter((u) => /\/(careers?|jobs?|openings?|positions?|roles?)\/[^/]+/i.test(u))
      .slice(0, 16);

    return locs.map((jobUrl) => {
      const slug = jobUrl.split('/').filter(Boolean).pop() || 'Opening';
      const title = decodeURIComponent(slug)
        .replace(/[-_]+/g, ' ')
        .replace(/\b\d{4,}\b/g, '')
        .trim()
        .replace(/\b\w/g, (c) => c.toUpperCase());
      return {
        id: `sitemap_${makeSourceId(companyName, jobUrl)}`,
        title: title.length >= 4 ? title : `${companyName} Role`,
        company: companyName,
        location: 'See Career Page',
        salary: 'Not listed',
        description: `${title} role discovered on ${companyName} official career sitemap (${jobUrl}).`,
        url: jobUrl,
        source: `${companyName} Careers`,
      };
    });
  } catch {
    return [];
  }
}

async function runDirectAtsAdapter(
  adapterType: CareerAdapterType,
  cfg: Record<string, unknown>,
  company: string,
  resolvedUrl: string,
  priorityOpts: BoardPriorityOptions = {}
): Promise<{
  jobs: ScrapedCareerJob[];
  detectedAdapter: CareerAdapterType;
  detectedConfig: Record<string, unknown>;
  resolvedUrl: string;
} | null> {
  if (adapterType === 'greenhouse' && cfg.slug) {
    const jobs = await fetchGreenhouseSingle(String(cfg.slug), company, Boolean(cfg.eu), priorityOpts);
    return { jobs, detectedAdapter: 'greenhouse', detectedConfig: cfg, resolvedUrl };
  }
  if (adapterType === 'lever' && cfg.slug) {
    const jobs = await fetchLeverSingle(String(cfg.slug), company, priorityOpts);
    return { jobs, detectedAdapter: 'lever', detectedConfig: cfg, resolvedUrl };
  }
  if (adapterType === 'ashby' && cfg.slug) {
    const jobs = await fetchAshbySingle(String(cfg.slug), company, priorityOpts);
    return { jobs, detectedAdapter: 'ashby', detectedConfig: cfg, resolvedUrl };
  }
  if (adapterType === 'workable' && cfg.slug) {
    const res = await fetchWorkableBoards([String(cfg.slug)]);
    return { jobs: res.jobs, detectedAdapter: 'workable', detectedConfig: cfg, resolvedUrl };
  }
  if (adapterType === 'smartrecruiters' && cfg.slug) {
    const res = await fetchSmartRecruitersBoards([String(cfg.slug)]);
    return { jobs: res.jobs, detectedAdapter: 'smartrecruiters', detectedConfig: cfg, resolvedUrl };
  }
  if (adapterType === 'recruitee' && cfg.slug) {
    const res = await fetchRecruiteeBoards([String(cfg.slug)]);
    return { jobs: res.jobs, detectedAdapter: 'recruitee', detectedConfig: cfg, resolvedUrl };
  }
  if (adapterType === 'workday' && cfg.tenant && cfg.site) {
    const res = await fetchWorkdayBoards([
      {
        tenant: String(cfg.tenant),
        host: String(cfg.host || 'wd5'),
        site: String(cfg.site),
        company,
      },
    ]);
    return { jobs: res.jobs, detectedAdapter: 'workday', detectedConfig: cfg, resolvedUrl };
  }
  return null;
}

async function fetchCareerJsonFeeds(
  html: string,
  baseUrl: string,
  company: string
): Promise<ScrapedCareerJob[]> {
  const candidates = new Set<string>();
  for (const m of html.matchAll(/["']((?:https?:\/\/[^"']+|\/[^"']+)?(?:careers[-_]?jobs|open[-_]?positions|jobs)\.json(?:\?[^"']*)?)["']/gi)) {
    try {
      candidates.add(new URL(m[1], baseUrl).toString());
    } catch {
      // ignore invalid URL
    }
  }
  for (const jsonUrl of Array.from(candidates).slice(0, 2)) {
    const res = await safePublicFetch(jsonUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'KaisifOS-CareerCrawler/2.0' },
      timeoutMs: 5500,
    });
    if (!res.ok || !res.text) continue;
    try {
      const data = JSON.parse(res.text);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.jobs)
        ? data.jobs
        : Array.isArray(data?.data)
        ? data.data
        : [];
      if (list.length === 0) continue;
      const mapped = list
        .filter((item: any) => item?.title || item?.jobTitle || item?.text)
        .slice(0, 40)
        .map((item: any) => {
          const title = String(item.title || item.jobTitle || item.text).trim();
          const urlRaw = item.absolute_url || item.applyUrl || item.url || item.hostedUrl || baseUrl;
          let applyUrl = baseUrl;
          try {
            applyUrl = new URL(String(urlRaw), baseUrl).toString();
          } catch {
            applyUrl = baseUrl;
          }
          const loc = String(
            item.location?.name || item.location || item.locationsText || item.city || 'Not specified'
          ).trim();
          return {
            id: `feed_${makeSourceId(company, `${applyUrl}::${title}`)}`,
            title,
            company,
            location: loc,
            salary: String(item.salary || 'Not listed'),
            description: decodeAndStripHtml(
              String(item.description || item.content || `${title} at ${company} (${loc}).`)
            ).slice(0, 12000),
            url: applyUrl,
            source: `${company} Careers`,
            postedAt: item.postedAt || item.first_published || null,
          };
        });
      if (mapped.length > 0) return mapped;
    } catch {
      // Try next JSON URL
    }
  }
  return [];
}

async function extractFromCareerHtml(
  fetchedHtml: string,
  resolvedUrl: string,
  company: string
): Promise<{
  jobs: ScrapedCareerJob[];
  detectedAdapter: CareerAdapterType;
  detectedConfig: Record<string, unknown>;
} | null> {
  // 1. Embedded ATS boards (highest signal + full descriptions)
  const embedded = detectEmbeddedAtsBoards(fetchedHtml);
  const directChecks: Array<[CareerAdapterType, Record<string, unknown>]> = [];
  if (embedded.greenhouse[0]) directChecks.push(['greenhouse', { slug: embedded.greenhouse[0] }]);
  if (embedded.lever[0]) directChecks.push(['lever', { slug: embedded.lever[0] }]);
  if (embedded.ashby[0]) directChecks.push(['ashby', { slug: embedded.ashby[0] }]);
  if (embedded.workday[0]) {
    const wd = embedded.workday[0];
    directChecks.push(['workday', { tenant: wd.tenant, host: wd.host || 'wd5', site: wd.site }]);
  }
  if (embedded.workable[0]) directChecks.push(['workable', { slug: embedded.workable[0] }]);
  if (embedded.smartrecruiters[0]) directChecks.push(['smartrecruiters', { slug: embedded.smartrecruiters[0] }]);
  if (embedded.recruitee[0]) directChecks.push(['recruitee', { slug: embedded.recruitee[0] }]);

  for (const [adapterType, cfg] of directChecks) {
    try {
      const res = await runDirectAtsAdapter(adapterType, cfg, company, resolvedUrl);
      if (res && res.jobs.length > 0) {
        return { jobs: res.jobs, detectedAdapter: res.detectedAdapter, detectedConfig: res.detectedConfig };
      }
    } catch {
      // Continue trying fallback extractors
    }
  }

  // 2. Schema.org JobPosting JSON-LD
  const ldJobs = extractJsonLdJobPostings(fetchedHtml, resolvedUrl, company);
  if (ldJobs.length > 0) {
    return { jobs: ldJobs, detectedAdapter: 'json_ld', detectedConfig: {} };
  }

  // 3. Inline career JSON feeds (e.g., Postman careers-jobs.json)
  const feedJobs = await fetchCareerJsonFeeds(fetchedHtml, resolvedUrl, company);
  if (feedJobs.length > 0) {
    return { jobs: feedJobs, detectedAdapter: 'career_page', detectedConfig: {} };
  }

  // 4. Next.js / SPA embedded JSON
  const nextJobs = extractNextDataJobPostings(fetchedHtml, resolvedUrl, company);
  if (nextJobs.length > 0) {
    return { jobs: nextJobs, detectedAdapter: 'career_page', detectedConfig: {} };
  }

  // 5. India Enterprise Portals (Keka Hire embed JSON API + Darwinbox/Keka HTML)
  const kekaApiJobs = await fetchKekaEmbedApiJobs(fetchedHtml, resolvedUrl, company);
  if (kekaApiJobs.length > 0) {
    return { jobs: kekaApiJobs, detectedAdapter: 'keka_darwinbox', detectedConfig: {} };
  }

  const kdJobs = extractKekaOrDarwinboxJobs(fetchedHtml, resolvedUrl, company);
  if (kdJobs.length > 0) {
    return { jobs: kdJobs, detectedAdapter: 'keka_darwinbox', detectedConfig: {} };
  }

  // 6. Semantic HTML career anchors
  const anchorJobs = extractCareerPageAnchors(fetchedHtml, resolvedUrl, company);
  if (anchorJobs.length > 0) {
    return { jobs: anchorJobs, detectedAdapter: 'career_page', detectedConfig: {} };
  }

  return null;
}

function discoverCtaPortalLinks(html: string, baseUrl: string): string[] {
  const scored = new Map<string, number>();
  let baseOrigin = '';
  let normalizedBase = '';
  try {
    const parsedBase = new URL(baseUrl);
    baseOrigin = parsedBase.origin;
    normalizedBase = parsedBase.toString().replace(/\/$/, '').toLowerCase();
  } catch {
    return [];
  }

  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = (match[1] || '').trim();
    const label = decodeAndStripHtml(match[2] || '').replace(/\s+/g, ' ').trim();
    if (!href) continue;

    let absUrl = '';
    try {
      const u = new URL(href, baseUrl);
      if (!/^https?:$/i.test(u.protocol)) continue;
      absUrl = u.toString();
    } catch {
      continue;
    }

    if (absUrl.replace(/\/$/, '').toLowerCase() === normalizedBase) continue;
    const direct = detectDirectAtsFromUrl(absUrl);
    let score = 0;
    if (direct && direct.adapter_type !== 'keka_darwinbox') score += 100;
    else if (direct?.adapter_type === 'keka_darwinbox' || /\.keka\.com|\.darwinbox\.in/i.test(absUrl)) score += 90;

    if (
      /^(?:view|see|explore|browse|search)\s+(?:all\s+)?(?:open\s+)?(?:roles|jobs|positions|openings)|open\s+(?:roles|positions|jobs)|all\s+openings|join\s+(?:our\s+)?team/i.test(
        label
      )
    ) {
      score += 75;
    } else if (/open[-_]?positions|\/all[-_]?jobs|\/jobs\/?$|\/careers\/open/i.test(absUrl)) {
      score += 65;
    }

    if (absUrl.startsWith(baseOrigin) && score > 0) score += 10;
    if (score >= 65) {
      scored.set(absUrl, Math.max(scored.get(absUrl) || 0, score));
    }
  }

  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([url]) => url);
}

export async function extractJobsFromCareerSource(
  source: Pick<CareerSourceRecord, 'company_name' | 'career_url' | 'adapter_type' | 'adapter_config'>,
  priorityOpts: BoardPriorityOptions = {}
): Promise<{
  jobs: ScrapedCareerJob[];
  detectedAdapter: CareerAdapterType;
  detectedConfig: Record<string, unknown>;
  resolvedUrl: string;
}> {
  const company = source.company_name || inferCompanyNameFromUrl(source.career_url);
  const rawUrl = source.career_url.trim();
  const check = validateSafePublicUrl(rawUrl, { allowLocalDev: false });
  if (!check.ok || !check.url) {
    throw new Error(check.reason || 'Invalid or unsafe career page URL');
  }

  const directMatch =
    source.adapter_type && source.adapter_type !== 'auto' && source.adapter_type !== 'career_page'
      ? {
          adapter_type: source.adapter_type as CareerAdapterType,
          adapter_config: source.adapter_config || {},
        }
      : detectDirectAtsFromUrl(check.url.toString());

  if (directMatch && directMatch.adapter_type !== 'keka_darwinbox') {
    const directRes = await runDirectAtsAdapter(
      directMatch.adapter_type,
      directMatch.adapter_config || {},
      company,
      rawUrl,
      priorityOpts
    );
    if (directRes) return directRes;
  }

  // If user pasted a root homepage (e.g. https://company.com), try common career paths cleanly
  const candidateUrls = [check.url.toString()];
  if (check.url.pathname === '/' || check.url.pathname === '') {
    candidateUrls.push(
      `${check.url.origin}/careers`,
      `${check.url.origin}/jobs`,
      `${check.url.origin}/company/careers`
    );
  }

  let fetchedHtml = '';
  let resolvedUrl = check.url.toString();
  let lastFetchError = '';

  for (const candidateUrl of candidateUrls) {
    const fetched = await safePublicFetch(candidateUrl, {
      headers: {
        'User-Agent': 'KaisifOS-CareerCrawler/2.0',
        Accept: 'text/html,application/xhtml+xml',
      },
      timeoutMs: 6500,
      maxRedirects: 3,
    });
    if (fetched.ok && fetched.text) {
      fetchedHtml = fetched.text;
      resolvedUrl = fetched.finalUrl;
      if (candidateUrl !== check.url.toString() || /career|job|opening|position|greenhouse|lever|ashby|workday|keka/i.test(fetchedHtml)) {
        break;
      }
    } else {
      lastFetchError = fetched.error || `HTTP ${fetched.status}`;
    }
  }

  if (!fetchedHtml) {
    throw new Error(lastFetchError || 'Unable to load career page');
  }

  const directExtracted = await extractFromCareerHtml(fetchedHtml, resolvedUrl, company);
  if (directExtracted) {
    return { ...directExtracted, resolvedUrl };
  }

  // 7. Depth-1 CTA & ATS portal hop ("View Open Roles" -> hr.keka.com/careers, /open-positions, etc.)
  const ctaLinks = discoverCtaPortalLinks(fetchedHtml, resolvedUrl);
  for (const ctaUrl of ctaLinks) {
    const ctaDirect = detectDirectAtsFromUrl(ctaUrl);
    if (ctaDirect && ctaDirect.adapter_type !== 'keka_darwinbox') {
      try {
        const res = await runDirectAtsAdapter(ctaDirect.adapter_type, ctaDirect.adapter_config, company, ctaUrl);
        if (res && res.jobs.length > 0) return res;
      } catch {
        // Fall through to HTML/Keka extraction on CTA page
      }
    }
    const ctaFetched = await safePublicFetch(ctaUrl, {
      headers: {
        'User-Agent': 'KaisifOS-CareerCrawler/2.0',
        Accept: 'text/html,application/xhtml+xml',
      },
      timeoutMs: 6000,
      maxRedirects: 3,
    });
    if (ctaFetched.ok && ctaFetched.text) {
      const hopExtracted = await extractFromCareerHtml(ctaFetched.text, ctaFetched.finalUrl, company);
      if (hopExtracted && hopExtracted.jobs.length > 0) {
        return { ...hopExtracted, resolvedUrl: ctaFetched.finalUrl };
      }
    }
  }

  // 8. XML Sitemap job URL discovery
  const sitemapJobs = await extractSitemapJobPostings(resolvedUrl, company);
  if (sitemapJobs.length > 0) {
    return { jobs: sitemapJobs, detectedAdapter: 'sitemap', detectedConfig: {}, resolvedUrl };
  }

  return { jobs: [], detectedAdapter: directMatch?.adapter_type || 'career_page', detectedConfig: {}, resolvedUrl };
}

export async function probeCareerSourceUrl(
  rawUrl: string,
  companyHint?: string
): Promise<CareerProbeResult> {
  const t0 = Date.now();
  const normalizedUrl = /^https?:\/\//i.test(rawUrl.trim())
    ? rawUrl.trim()
    : `https://${rawUrl.trim()}`;
  const company = (companyHint || '').trim() || inferCompanyNameFromUrl(normalizedUrl);

  try {
    const { jobs, detectedAdapter, detectedConfig, resolvedUrl } = await extractJobsFromCareerSource({
      company_name: company,
      career_url: normalizedUrl,
      adapter_type: 'auto',
      adapter_config: {},
    });

    return {
      ok: true,
      company_name: company,
      career_url: resolvedUrl,
      adapter_type: detectedAdapter,
      adapter_config: detectedConfig,
      jobs_found: jobs.length,
      sample_roles: jobs.slice(0, 5).map((j) => ({
        title: j.title,
        location: j.location,
        url: j.url,
      })),
      latency_ms: Date.now() - t0,
    };
  } catch (err) {
    return {
      ok: false,
      company_name: company,
      career_url: normalizedUrl,
      adapter_type: 'career_page',
      adapter_config: {},
      jobs_found: 0,
      sample_roles: [],
      latency_ms: Date.now() - t0,
      error: (err as Error).message || 'Unable to probe career page',
    };
  }
}

function buildDefaultSeedSources(): CareerSourceRecord[] {
  const defaults = [
    ...CURATED_CAREER_PACKS[0].sources,
    ...CURATED_CAREER_PACKS[1].sources.slice(0, 5),
    ...CURATED_CAREER_PACKS[2].sources.slice(0, 4),
  ];
  return defaults.map((s) => ({
    id: makeSourceId(s.company_name, s.career_url),
    company_name: s.company_name,
    career_url: s.career_url,
    adapter_type: s.adapter_type,
    adapter_config: s.adapter_config || {},
    category_tag: s.category_tag,
    enabled: true,
    last_checked_at: null,
    last_status: 'pending',
    last_job_count: 0,
    last_error: '',
  }));
}

export async function listCareerSources(): Promise<CareerSourceRecord[]> {
  if (isNeonPostgresConfigured()) {
    const neonList = await listNeonCareerSources();
    if (Array.isArray(neonList) && neonList.length > 0) {
      return neonList;
    }
    if (Array.isArray(neonList) && neonList.length === 0) {
      const seed = buildDefaultSeedSources();
      for (const s of seed) {
        await upsertNeonCareerSource(s);
      }
      return seed;
    }
  }

  const local = readRuntimeJsonFile<CareerSourceRecord[]>('career-sources.json', []);
  if (Array.isArray(local) && local.length > 0) {
    return local;
  }
  const seed = buildDefaultSeedSources();
  writeRuntimeJsonFile('career-sources.json', seed);
  return seed;
}

export async function saveCareerSource(input: {
  id?: string;
  company_name?: string;
  career_url: string;
  adapter_type?: string;
  adapter_config?: Record<string, unknown>;
  category_tag?: string;
  enabled?: boolean;
  last_checked_at?: string | null;
  last_status?: string;
  last_job_count?: number;
  last_error?: string;
}): Promise<CareerSourceRecord> {
  const cleanUrl = /^https?:\/\//i.test(input.career_url.trim())
    ? input.career_url.trim()
    : `https://${input.career_url.trim()}`;
  const check = validateSafePublicUrl(cleanUrl, { allowLocalDev: false });
  if (!check.ok || !check.url) {
    throw new Error(check.reason || 'Invalid or unsafe career page URL');
  }

  const company = (input.company_name || '').trim() || inferCompanyNameFromUrl(check.url.toString());
  const detected = detectDirectAtsFromUrl(check.url.toString());
  const record: CareerSourceRecord = {
    id: input.id?.trim() || makeSourceId(company, check.url.toString()),
    company_name: company.slice(0, 100),
    career_url: check.url.toString().slice(0, 400),
    adapter_type:
      input.adapter_type && input.adapter_type !== 'auto'
        ? input.adapter_type
        : detected?.adapter_type || 'auto',
    adapter_config:
      input.adapter_config && Object.keys(input.adapter_config).length > 0
        ? input.adapter_config
        : detected?.adapter_config || {},
    category_tag: (input.category_tag || 'Direct Careers').trim().slice(0, 60),
    enabled: input.enabled !== false,
    last_checked_at: input.last_checked_at ?? null,
    last_status: input.last_status || 'pending',
    last_job_count: Number(input.last_job_count || 0),
    last_error: String(input.last_error || '').slice(0, 240),
  };

  if (isNeonPostgresConfigured()) {
    await upsertNeonCareerSource(record);
  }

  const local = readRuntimeJsonFile<CareerSourceRecord[]>('career-sources.json', []);
  const idx = local.findIndex((s) => s.id === record.id);
  if (idx >= 0) local[idx] = { ...local[idx], ...record };
  else local.unshift(record);
  writeRuntimeJsonFile('career-sources.json', local);

  return record;
}

export async function deleteCareerSourceById(id: string): Promise<boolean> {
  let deleted = false;
  if (isNeonPostgresConfigured()) {
    deleted = await deleteNeonCareerSource(id);
  }
  const local = readRuntimeJsonFile<CareerSourceRecord[]>('career-sources.json', []);
  const filtered = local.filter((s) => s.id !== id);
  if (filtered.length !== local.length) {
    writeRuntimeJsonFile('career-sources.json', filtered);
    deleted = true;
  }
  return deleted;
}

export async function importCuratedCareerPack(packId: string): Promise<{
  packName: string;
  addedCount: number;
  sources: CareerSourceRecord[];
}> {
  const pack = CURATED_CAREER_PACKS.find((p) => p.id === packId);
  if (!pack) {
    throw new Error(`Unknown starter pack: ${packId}`);
  }
  const existing = await listCareerSources();
  const existingUrls = new Set(existing.map((s) => s.career_url.toLowerCase().replace(/\/$/, '')));
  let addedCount = 0;

  for (const item of pack.sources) {
    const norm = item.career_url.toLowerCase().replace(/\/$/, '');
    if (existingUrls.has(norm)) continue;
    await saveCareerSource({
      company_name: item.company_name,
      career_url: item.career_url,
      adapter_type: item.adapter_type,
      adapter_config: item.adapter_config,
      category_tag: item.category_tag,
      enabled: true,
    });
    existingUrls.add(norm);
    addedCount += 1;
  }

  const updated = await listCareerSources();
  return { packName: pack.name, addedCount, sources: updated };
}

export async function scanManagedCareerSources(options?: {
  maxSources?: number;
  preferredCities?: string[];
  targetRoles?: string[];
}): Promise<{
  jobs: ScrapedCareerJob[];
  failedSources: string[];
  scannedCount: number;
}> {
  const all = await listCareerSources();
  const active = all.filter((s) => s.enabled).slice(0, options?.maxSources ?? 20);
  const priorityOpts: BoardPriorityOptions = {
    preferredCities: options?.preferredCities || [],
    targetRoles: options?.targetRoles || [],
  };
  const jobs: ScrapedCareerJob[] = [];
  const failedSources: string[] = [];

  await Promise.all(
    active.map(async (source) => {
      try {
        const res = await extractJobsFromCareerSource(source, priorityOpts);
        jobs.push(...res.jobs);
        const status = res.jobs.length > 0 ? 'ok' : 'empty';
        if (isNeonPostgresConfigured()) {
          await updateNeonCareerSourceHealth(source.id, {
            status,
            jobCount: res.jobs.length,
            error: '',
            adapterType: res.detectedAdapter,
            adapterConfig: res.detectedConfig,
          });
        }
      } catch (err) {
        const msg = (err as Error).message || 'Fetch error';
        failedSources.push(`${source.company_name} (${msg.slice(0, 32)})`);
        if (isNeonPostgresConfigured()) {
          await updateNeonCareerSourceHealth(source.id, {
            status: 'error',
            jobCount: 0,
            error: msg,
          });
        }
      }
    })
  );

  return { jobs, failedSources, scannedCount: active.length };
}
