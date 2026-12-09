import {
  detectEmbeddedAtsBoards,
  extractCareerPageAnchors,
  extractJsonLdJobPostings,
  extractKekaOrDarwinboxJobs,
  extractNextDataJobPostings,
  fetchRecruiteeBoards,
  fetchSmartRecruitersBoards,
  fetchWorkableBoards,
  fetchWorkdayBoards,
  safePublicFetch,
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
        career_url: 'https://www.keka.com/careers',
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
        career_url: 'https://boards.greenhouse.io/razorpay',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'razorpay' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'Postman',
        career_url: 'https://boards.greenhouse.io/postman',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'postman' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'BrowserStack',
        career_url: 'https://boards.greenhouse.io/browserstack',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'browserstack' },
        category_tag: 'India SaaS',
      },
      {
        company_name: 'Chargebee',
        career_url: 'https://boards.greenhouse.io/chargebee',
        adapter_type: 'greenhouse',
        adapter_config: { slug: 'chargebee' },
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
        career_url: 'https://apply.workable.com/raycast',
        adapter_type: 'workable',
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
        company_name: 'Framer',
        career_url: 'https://framer.recruitee.com/',
        adapter_type: 'recruitee',
        adapter_config: { slug: 'framer' },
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
        return { adapter_type: 'greenhouse', adapter_config: { slug: slug.toLowerCase() } };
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

async function fetchGreenhouseSingle(slug: string, companyHint?: string): Promise<ScrapedCareerJob[]> {
  const res = await fetch(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
    { signal: AbortSignal.timeout(6500) }
  );
  if (!res.ok) throw new Error(`Greenhouse HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.jobs) ? data.jobs : [];
  const company = companyHint || slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return list.slice(0, 30).map((j: any) => ({
    id: `gh_${slug}_${j.id}`,
    title: String(j.title || '').trim(),
    company,
    location: String(j.location?.name || 'Remote / Hybrid'),
    salary: 'Not listed',
    description: decodeAndStripHtml(j.content || '').slice(0, 12000),
    url: String(j.absolute_url || `https://boards.greenhouse.io/${slug}/jobs/${j.id}`),
    source: `${company} Careers`,
  }));
}

async function fetchLeverSingle(slug: string, companyHint?: string): Promise<ScrapedCareerJob[]> {
  const res = await fetch(
    `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
    { signal: AbortSignal.timeout(6500) }
  );
  if (!res.ok) throw new Error(`Lever HTTP ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) return [];
  const company = companyHint || slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return list.slice(0, 30).map((j: any) => ({
    id: `lever_${slug}_${j.id}`,
    title: String(j.text || '').trim(),
    company,
    location: String(j.categories?.location || 'Remote / Hybrid'),
    salary: 'Not listed',
    description: decodeAndStripHtml(j.descriptionPlain || j.description || '').slice(0, 12000),
    url: String(j.hostedUrl || `https://jobs.lever.co/${slug}/${j.id}`),
    source: `${company} Careers`,
  }));
}

async function fetchAshbySingle(slug: string, companyHint?: string): Promise<ScrapedCareerJob[]> {
  const res = await fetch(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`,
    { signal: AbortSignal.timeout(6500) }
  );
  if (!res.ok) throw new Error(`Ashby HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.jobs) ? data.jobs : [];
  const company = companyHint || slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return list.slice(0, 30).map((j: any) => ({
    id: `ashby_${slug}_${j.id}`,
    title: String(j.title || '').trim(),
    company,
    location: String(j.location || (j.isRemote ? 'Remote' : 'Hybrid')),
    salary: String(j.compensation?.compensationTierSummary || 'Not listed'),
    description: decodeAndStripHtml(j.descriptionPlain || j.descriptionHtml || '').slice(0, 12000),
    url: String(j.jobUrl || j.applyUrl || `https://jobs.ashbyhq.com/${slug}/${j.id}`),
    source: `${company} Careers`,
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

export async function extractJobsFromCareerSource(
  source: Pick<CareerSourceRecord, 'company_name' | 'career_url' | 'adapter_type' | 'adapter_config'>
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

  if (directMatch) {
    const cfg = directMatch.adapter_config || {};
    if (directMatch.adapter_type === 'greenhouse' && cfg.slug) {
      const jobs = await fetchGreenhouseSingle(String(cfg.slug), company);
      return { jobs, detectedAdapter: 'greenhouse', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
    if (directMatch.adapter_type === 'lever' && cfg.slug) {
      const jobs = await fetchLeverSingle(String(cfg.slug), company);
      return { jobs, detectedAdapter: 'lever', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
    if (directMatch.adapter_type === 'ashby' && cfg.slug) {
      const jobs = await fetchAshbySingle(String(cfg.slug), company);
      return { jobs, detectedAdapter: 'ashby', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
    if (directMatch.adapter_type === 'workable' && cfg.slug) {
      const res = await fetchWorkableBoards([String(cfg.slug)]);
      return { jobs: res.jobs, detectedAdapter: 'workable', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
    if (directMatch.adapter_type === 'smartrecruiters' && cfg.slug) {
      const res = await fetchSmartRecruitersBoards([String(cfg.slug)]);
      return { jobs: res.jobs, detectedAdapter: 'smartrecruiters', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
    if (directMatch.adapter_type === 'recruitee' && cfg.slug) {
      const res = await fetchRecruiteeBoards([String(cfg.slug)]);
      return { jobs: res.jobs, detectedAdapter: 'recruitee', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
    if (directMatch.adapter_type === 'workday' && cfg.tenant && cfg.site) {
      const res = await fetchWorkdayBoards([
        {
          tenant: String(cfg.tenant),
          host: String(cfg.host || 'wd5'),
          site: String(cfg.site),
          company,
        },
      ]);
      return { jobs: res.jobs, detectedAdapter: 'workday', detectedConfig: cfg, resolvedUrl: rawUrl };
    }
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
      if (candidateUrl !== check.url.toString() || /career|job|opening|position|greenhouse|lever|ashby|workday/i.test(fetchedHtml)) {
        break;
      }
    } else {
      lastFetchError = fetched.error || `HTTP ${fetched.status}`;
    }
  }

  if (!fetchedHtml) {
    throw new Error(lastFetchError || 'Unable to load career page');
  }

  // 1. Check for embedded ATS boards first (highest signal + full descriptions)
  const embedded = detectEmbeddedAtsBoards(fetchedHtml);
  if (embedded.greenhouse.length > 0) {
    const slug = embedded.greenhouse[0];
    const jobs = await fetchGreenhouseSingle(slug, company).catch(() => []);
    if (jobs.length > 0) {
      return { jobs, detectedAdapter: 'greenhouse', detectedConfig: { slug }, resolvedUrl };
    }
  }
  if (embedded.lever.length > 0) {
    const slug = embedded.lever[0];
    const jobs = await fetchLeverSingle(slug, company).catch(() => []);
    if (jobs.length > 0) {
      return { jobs, detectedAdapter: 'lever', detectedConfig: { slug }, resolvedUrl };
    }
  }
  if (embedded.ashby.length > 0) {
    const slug = embedded.ashby[0];
    const jobs = await fetchAshbySingle(slug, company).catch(() => []);
    if (jobs.length > 0) {
      return { jobs, detectedAdapter: 'ashby', detectedConfig: { slug }, resolvedUrl };
    }
  }
  if (embedded.workday.length > 0) {
    const wd = embedded.workday[0];
    const wdRes = await fetchWorkdayBoards([wd], { maxBoards: 1 });
    if (wdRes.jobs.length > 0) {
      return {
        jobs: wdRes.jobs,
        detectedAdapter: 'workday',
        detectedConfig: { tenant: wd.tenant, host: wd.host || 'wd5', site: wd.site },
        resolvedUrl,
      };
    }
  }
  if (embedded.workable.length > 0) {
    const slug = embedded.workable[0];
    const wkRes = await fetchWorkableBoards([slug]);
    if (wkRes.jobs.length > 0) {
      return { jobs: wkRes.jobs, detectedAdapter: 'workable', detectedConfig: { slug }, resolvedUrl };
    }
  }
  if (embedded.recruitee.length > 0) {
    const slug = embedded.recruitee[0];
    const rcRes = await fetchRecruiteeBoards([slug]);
    if (rcRes.jobs.length > 0) {
      return { jobs: rcRes.jobs, detectedAdapter: 'recruitee', detectedConfig: { slug }, resolvedUrl };
    }
  }

  // 2. Schema.org JobPosting JSON-LD
  const ldJobs = extractJsonLdJobPostings(fetchedHtml, resolvedUrl, company);
  if (ldJobs.length > 0) {
    return { jobs: ldJobs, detectedAdapter: 'json_ld', detectedConfig: {}, resolvedUrl };
  }

  // 3. Next.js / SPA embedded JSON
  const nextJobs = extractNextDataJobPostings(fetchedHtml, resolvedUrl, company);
  if (nextJobs.length > 0) {
    return { jobs: nextJobs, detectedAdapter: 'career_page', detectedConfig: {}, resolvedUrl };
  }

  // 4. India Enterprise Portals (Keka / Darwinbox)
  const kdJobs = extractKekaOrDarwinboxJobs(fetchedHtml, resolvedUrl, company);
  if (kdJobs.length > 0) {
    return { jobs: kdJobs, detectedAdapter: 'keka_darwinbox', detectedConfig: {}, resolvedUrl };
  }

  // 5. Semantic HTML career anchors
  const anchorJobs = extractCareerPageAnchors(fetchedHtml, resolvedUrl, company);
  if (anchorJobs.length > 0) {
    return { jobs: anchorJobs, detectedAdapter: 'career_page', detectedConfig: {}, resolvedUrl };
  }

  // 6. XML Sitemap job URL discovery
  const sitemapJobs = await extractSitemapJobPostings(resolvedUrl, company);
  if (sitemapJobs.length > 0) {
    return { jobs: sitemapJobs, detectedAdapter: 'sitemap', detectedConfig: {}, resolvedUrl };
  }

  return { jobs: [], detectedAdapter: 'career_page', detectedConfig: {}, resolvedUrl };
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
}): Promise<{
  jobs: ScrapedCareerJob[];
  failedSources: string[];
  scannedCount: number;
}> {
  const all = await listCareerSources();
  const active = all.filter((s) => s.enabled).slice(0, options?.maxSources ?? 20);
  const jobs: ScrapedCareerJob[] = [];
  const failedSources: string[] = [];

  await Promise.all(
    active.map(async (source) => {
      try {
        const res = await extractJobsFromCareerSource(source);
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
