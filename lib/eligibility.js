/**
 * Shared HTML decoding, canonical cross-source fingerprinting, full-JD requirement parsing,
 * and strict allowlist geo/work-auth/seniority eligibility gate used across Next.js live scouting,
 * Neon Postgres deduplication, deterministic scoring, LLM guardrails, and scripts/scout.js.
 */

const CITY_ALIAS_MAP = {
  hyderabad: [
    'hyderabad',
    'hyd',
    'secunderabad',
    'telangana',
    'hitec city',
    'hitech city',
    'gachibowli',
    'madhapur',
    'kondapur',
    'jubilee hills',
    'banjara hills',
    'financial district',
  ],
  bengaluru: ['bengaluru', 'bangalore', 'blr', 'karnataka', 'whitefield', 'koramangala', 'hsr layout'],
  bangalore: ['bengaluru', 'bangalore', 'blr', 'karnataka', 'whitefield', 'koramangala', 'hsr layout'],
  mumbai: ['mumbai', 'bombay', 'navi mumbai', 'thane', 'powai', 'bkc'],
  delhi: ['delhi', 'new delhi', 'ncr', 'gurugram', 'gurgaon', 'noida'],
  chennai: ['chennai', 'madras'],
  pune: ['pune', 'hinjewadi', 'kharadi'],
};

const KNOWN_NON_TARGET_LOCATIONS = [
  'bengaluru',
  'bangalore',
  'mumbai',
  'pune',
  'delhi',
  'new delhi',
  'gurugram',
  'gurgaon',
  'noida',
  'chennai',
  'kolkata',
  'ahmedabad',
  'jaipur',
  'kochi',
  'indore',
  'chandigarh',
  'coimbatore',
  'san francisco',
  'bay area',
  'new york',
  'nyc',
  'seattle',
  'austin',
  'boston',
  'chicago',
  'los angeles',
  'washington',
  'arlington',
  'silver spring',
  'manassas',
  'gaithersburg',
  'largo',
  'atlanta',
  'denver',
  'miami',
  'dallas',
  'houston',
  'philadelphia',
  'san diego',
  'san jose',
  'palo alto',
  'mountain view',
  'sunnyvale',
  'menlo park',
  'london',
  'berlin',
  'munich',
  'frankfurt',
  'hamburg',
  'amsterdam',
  'paris',
  'toronto',
  'vancouver',
  'montreal',
  'dublin',
  'zurich',
  'geneva',
  'sydney',
  'melbourne',
  'singapore',
  'dubai',
  'uae',
  'abu dhabi',
  'stockholm',
  'madrid',
  'barcelona',
  'lisbon',
  'warsaw',
  'prague',
  'vienna',
  'brussels',
  'copenhagen',
  'oslo',
  'helsinki',
  'tokyo',
  'seoul',
  'hong kong',
  'taipei',
  'manila',
  'jakarta',
  'kuala lumpur',
  'bangkok',
  'ho chi minh',
  'tel aviv',
  'sao paulo',
  'mexico city',
  'buenos aires',
  'bogota',
  'santiago',
  'lagos',
  'nairobi',
  'cairo',
  'johannesburg',
  'united states',
  'usa',
  'u.s.',
  'u.s.a.',
  'canada',
  'united kingdom',
  'germany',
  'france',
  'netherlands',
  'australia',
  'ireland',
  'spain',
  'italy',
  'poland',
  'sweden',
  'switzerland',
  'austria',
  'belgium',
  'denmark',
  'norway',
  'finland',
  'portugal',
  'brazil',
  'mexico',
  'argentina',
  'colombia',
  'chile',
  'japan',
  'south korea',
  'china',
  'philippines',
  'indonesia',
  'malaysia',
  'thailand',
  'vietnam',
  'israel',
];

export function decodeAndStripHtml(input) {
  if (!input || typeof input !== 'string') return '';

  let decoded = input
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&ndash;|&mdash;/gi, '-')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = parseInt(code, 10);
      return Number.isFinite(n) && n > 0 && n < 65535 ? String.fromCharCode(n) : ' ';
    });

  // Remove script/style blocks completely before stripping tags
  decoded = decoded
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');

  // Preserve sentence/line boundaries for block tags; strip inline formatting tags without adding stray spaces before punctuation
  decoded = decoded
    .replace(/<\/?(?:p|div|li|br|hr|h[1-6]|tr|td|th|section|article|blockquote|ul|ol)\b[^>]*>/gi, ' ')
    .replace(/<\/?(?:b|strong|em|i|u|span|a|small|code|sub|sup)\b[^>]*>/gi, '');

  let previous;
  let guard = 0;
  do {
    previous = decoded;
    decoded = decoded.replace(/<[^>]*>/g, ' ');
    guard++;
  } while (decoded !== previous && guard < 12);

  return decoded.replace(/\s+/g, ' ').trim();
}

export function extractRequiredYearsStrict(fullText) {
  if (!fullText || typeof fullText !== 'string') return null;

  const nonReqYearsRegex =
    /\b\d{1,2}\+?\s*years?\s+(?:in\s+business|of\s+history|old|ago|strong|legacy|founded|operating|market\s+presence|combined|collective|industry\s+leadership)\b/gi;
  const upperBoundPrefixRegex = /\b(?:up\s+to|less\s+than|under|below|0\s*(?:to|[-–])\s*)\s*$/i;

  const sentences = fullText.split(/[\n.!?;]+/);
  let requiredYears = null;

  for (const rawSentence of sentences) {
    const s = rawSentence.trim();
    if (!s) continue;
    const cleaned = s.replace(nonReqYearsRegex, '');
    const yearsMatches = [
      ...cleaned.matchAll(
        /(?:minimum(?:\s+of)?|at\s+least|requires?|requiring|with|having)?\s*\b(\d{1,2})\s*(?:[-–to]+\s*(\d{1,2}))?\s*\+?\s*(?:years?|yrs?)\b/gi
      ),
    ];
    for (const m of yearsMatches) {
      const idx = m.index ?? 0;
      const prefixWindow = cleaned.slice(Math.max(0, idx - 18), idx);
      if (upperBoundPrefixRegex.test(prefixWindow)) continue;

      const minY = parseInt(m[1], 10);
      if (Number.isFinite(minY) && minY <= 25) {
        requiredYears = requiredYears === null ? minY : Math.max(requiredYears, minY);
      }
    }
  }

  return requiredYears;
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeWord(text, token) {
  const clean = String(token || '').trim();
  if (!clean) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(clean)}(?:$|[^a-z0-9])`, 'i').test(text);
}

/**
 * Normalizes a company name, role title, and optional location into a canonical cross-source key
 * so identical jobs across Career Pages, Greenhouse, Lever, Ashby, JSearch, and Internshala merge cleanly.
 */
export function buildCanonicalJobKey(company, title, location = '') {
  const cleanCompany = String(company || 'unknown')
    .toLowerCase()
    .replace(
      /\b(private|pvt|limited|ltd|inc|incorporated|llc|llp|corp|corporation|co|company|technologies|technology|tech|software|solutions|services|labs|lab|group|holdings|global|india|international|gmbh|ag|plc)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]+/g, '')
    .trim();

  const knownLocTokens = [
    ...Object.values(CITY_ALIAS_MAP).flat(),
    ...KNOWN_NON_TARGET_LOCATIONS,
    'india',
    'remote',
    'hybrid',
    'maryland',
    'virginia',
    'california',
    'texas',
    'georgia',
    'florida',
    'massachusetts',
    'illinois',
    'colorado',
    'arizona',
    'north carolina',
  ]
    .map(escapeRegExp)
    .join('|');
  const trailingLocPhraseRegex = new RegExp(
    `\\s+(?:at\\s+[a-z0-9.&'\\s]+?\\s+)?\\bin\\s+(?:${knownLocTokens})(?:[,\\s]+[a-z\\s]+)?$`,
    'i'
  );

  const cleanTitle = String(title || 'role')
    .toLowerCase()
    // Strip trailing location/company phrases like "at ATCC in Gaithersburg, Maryland" without stripping "in Growth"
    .replace(trailingLocPhraseRegex, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(fresher|entry\s*level|immediate\s*joiner|remote|hybrid|onsite|on-site|hyderabad|bangalore|bengaluru|india|full\s*time|req\s*#?\d+)\b/gi, ' ')
    .replace(/\b(jr\.?|junior)\b/g, 'associate')
    .replace(/\bapm\b/g, 'associateproductmanager')
    .replace(/\bpmm\b/g, 'productmarketingmanager')
    .replace(/[^a-z0-9]+/g, '')
    .trim();

  const locLower = String(location || '').toLowerCase();
  let geoBucket = 'global';
  if (/\b(hyderabad|hyd|secunderabad|telangana|gachibowli|hitec|madhapur)\b/i.test(locLower)) {
    geoBucket = 'hyd';
  } else if (/\b(remote|wfh|work from home|anywhere|worldwide)\b/i.test(locLower)) {
    geoBucket = 'remote';
  } else if (/\b(india|bengaluru|bangalore|mumbai|pune|delhi|gurugram|gurgaon|noida|chennai)\b/i.test(locLower)) {
    geoBucket = 'in';
  }

  return `${cleanCompany || 'company'}::${cleanTitle || 'role'}::${geoBucket}`;
}

/**
 * Normalizes a job application URL so duplicate rows across aggregators / tracking params /
 * Greenhouse hosts (`boards.greenhouse.io` vs `job-boards.greenhouse.io`) resolve cleanly.
 */
export function normalizeApplyUrl(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s || !/^https?:\/\//i.test(s)) return '';
  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^job-boards\./, 'boards.');
    const pathClean = parsed.pathname.replace(/\/+$/, '');
    // Canonicalize LinkedIn job URLs across regional subdomains (in.linkedin.com vs linkedin.com) & slugs
    if (host.endsWith('linkedin.com')) {
      const liMatch = pathClean.match(/\/jobs\/view\/(?:.*-)?(\d{6,})/);
      if (liMatch) {
        return `https://linkedin.com/jobs/view/${liMatch[1]}`;
      }
    }
    const stripParams = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'ref',
      'trk',
      'trkInfo',
      'gh_src',
      'source',
      'si',
      'fbclid',
      'gclid',
      'mc_cid',
      'mc_eid',
      'currentJobId',
    ];
    for (const key of stripParams) {
      parsed.searchParams.delete(key);
    }
    const qs = parsed.searchParams.toString();
    return `https://${host}${pathClean}${qs ? `?${qs}` : ''}`;
  } catch {
    return s.toLowerCase().split('#')[0].replace(/\/+$/, '');
  }
}

/**
 * Ranks job source URLs so official Company Career Pages and Direct-ATS links
 * always take priority over aggregators like JSearch or Internshala when merging duplicates.
 */
export function getSourceUrlPriority(sourceOrUrl = '') {
  const s = String(sourceOrUrl || '').toLowerCase();
  if (s.includes('career') || s.includes('greenhouse') || s.includes('lever') || s.includes('ashby')) return 100;
  if (s.includes('workday') || s.includes('myworkdayjobs')) return 98;
  if (s.includes('workable') || s.includes('smartrecruiters') || s.includes('recruitee') || s.includes('keka') || s.includes('darwinbox')) return 95;
  if (s.includes('webhook') || s.includes('clipper')) return 85;
  if (s.includes('himalayas') || s.includes('remotive') || s.includes('remoteok')) return 80;
  if (s.includes('internshala') || s.includes('arbeitnow') || s.includes('themuse')) return 70;
  if (s.includes('jsearch') || s.includes('naukri') || s.includes('linkedin') || s.includes('wellfound') || s.includes('indeed')) return 55;
  return 60;
}

const MONTH_NAME_MAP = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/**
 * Normalizes structured ATS timestamps (ISO, epoch ms/sec) or relative portal strings
 * ("Posted Today", "Posted Yesterday", "Posted 12 Days Ago", "Posted 30+ Days Ago", "March 4, 2025")
 * into a clean YYYY-MM-DD date and age in days.
 */
export function normalizePostingDate(rawValue, nowInput = new Date()) {
  if (rawValue === undefined || rawValue === null || rawValue === '') return null;
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const nowMs = now.getTime();
  const DAY_MS = 24 * 60 * 60 * 1000;

  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const ms = rawValue > 1e12 ? rawValue : rawValue > 1e9 ? rawValue * 1000 : NaN;
    if (Number.isFinite(ms)) {
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 2015 && d.getUTCFullYear() <= now.getUTCFullYear() + 2) {
        return {
          isoDate: d.toISOString().slice(0, 10),
          ageDays: Math.floor((nowMs - d.getTime()) / DAY_MS),
          isApproximatePlus: false,
        };
      }
    }
    return null;
  }

  const rawStr = String(rawValue).trim();
  if (!rawStr) return null;

  // Numeric string epoch (e.g. Arbeitnow unix seconds or Lever ms)
  if (/^\d{10,13}$/.test(rawStr)) {
    return normalizePostingDate(Number(rawStr), now);
  }

  // Relative phrases ("Posted Today", "Posted Yesterday", "Posted 30+ Days Ago", "Posted 2 months ago", "Posted 1 year ago")
  const lower = rawStr.toLowerCase();
  if (/\b(?:today|just\s+now|hours?\s+ago|mins?\s+ago|minutes?\s+ago)\b/.test(lower)) {
    return { isoDate: now.toISOString().slice(0, 10), ageDays: 0, isApproximatePlus: false };
  }
  if (/\byesterday\b/.test(lower)) {
    const d = new Date(nowMs - DAY_MS);
    return { isoDate: d.toISOString().slice(0, 10), ageDays: 1, isApproximatePlus: false };
  }
  const relMatch = lower.match(/\b(\d{1,3})\s*(\+)?\s*(days?|weeks?|wks?|months?|mos?|years?|yrs?)\s+ago\b/);
  if (relMatch) {
    const num = parseInt(relMatch[1], 10);
    const plus = Boolean(relMatch[2]);
    const unit = relMatch[3];
    let days = num;
    if (unit.startsWith('w')) days = num * 7;
    else if (unit.startsWith('m')) days = num * 30;
    else if (unit.startsWith('y')) days = num * 365;
    if (Number.isFinite(days) && days >= 0 && days <= 3650) {
      const d = new Date(nowMs - days * DAY_MS);
      return { isoDate: d.toISOString().slice(0, 10), ageDays: days, isApproximatePlus: plus };
    }
  }

  // Standard ISO YYYY-MM-DD (with optional time)
  const isoMatch = rawStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const yr = parseInt(isoMatch[1], 10);
    const mo = parseInt(isoMatch[2], 10);
    const dy = parseInt(isoMatch[3], 10);
    if (yr >= 2015 && yr <= now.getUTCFullYear() + 2 && mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      const d = new Date(Date.UTC(yr, mo - 1, dy));
      if (!Number.isNaN(d.getTime())) {
        return {
          isoDate: d.toISOString().slice(0, 10),
          ageDays: Math.floor((nowMs - d.getTime()) / DAY_MS),
          isApproximatePlus: false,
        };
      }
    }
  }

  // Month name formats: "March 14, 2025" or "14 Mar 2025"
  const mdyMatch = rawStr.match(/\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (mdyMatch && MONTH_NAME_MAP[mdyMatch[1].toLowerCase()] !== undefined) {
    const mo = MONTH_NAME_MAP[mdyMatch[1].toLowerCase()];
    const dy = parseInt(mdyMatch[2], 10);
    const yr = parseInt(mdyMatch[3], 10);
    const d = new Date(Date.UTC(yr, mo, dy));
    if (!Number.isNaN(d.getTime()) && yr >= 2015 && yr <= now.getUTCFullYear() + 2) {
      return {
        isoDate: d.toISOString().slice(0, 10),
        ageDays: Math.floor((nowMs - d.getTime()) / DAY_MS),
        isApproximatePlus: false,
      };
    }
  }

  const dmyMatch = rawStr.match(/\b(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})\b/);
  if (dmyMatch && MONTH_NAME_MAP[dmyMatch[2].toLowerCase()] !== undefined) {
    const dy = parseInt(dmyMatch[1], 10);
    const mo = MONTH_NAME_MAP[dmyMatch[2].toLowerCase()];
    const yr = parseInt(dmyMatch[3], 10);
    const d = new Date(Date.UTC(yr, mo, dy));
    if (!Number.isNaN(d.getTime()) && yr >= 2015 && yr <= now.getUTCFullYear() + 2) {
      return {
        isoDate: d.toISOString().slice(0, 10),
        ageDays: Math.floor((nowMs - d.getTime()) / DAY_MS),
        isApproximatePlus: false,
      };
    }
  }

  const parsedMs = Date.parse(rawStr);
  if (Number.isFinite(parsedMs)) {
    const d = new Date(parsedMs);
    if (d.getUTCFullYear() >= 2015 && d.getUTCFullYear() <= now.getUTCFullYear() + 2) {
      return {
        isoDate: d.toISOString().slice(0, 10),
        ageDays: Math.floor((nowMs - d.getTime()) / DAY_MS),
        isApproximatePlus: false,
      };
    }
  }

  return null;
}

/**
 * Evaluates true job listing freshness & expiry across 5 signals:
 * 1. Explicit closed/filled/expired wording in the posting
 * 2. Expired cohort/program year in title or opening start-date clauses (e.g. "[2025] APM - New Grad" in 2026)
 * 3. Past validThrough / application deadline date
 * 4. Verified ATS or JD posting date (postedAt) exceeding maxAgeDays (default 45d)
 * 5. Discovery age check (UI warning when a stored unapplied job was found > maxAgeDays ago without a fresh postedAt)
 */
export function evaluateListingFreshness(job = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1; // 1..12
  const maxAgeDays = Math.max(7, Math.min(180, Number(options.maxAgeDays) || 45));

  const title = String(job?.title || '').trim();
  const cleanDesc = decodeAndStripHtml(String(job?.description || job?.descriptionSnippet || ''));
  const combined = `${title}\n${cleanDesc}`;

  // 1. Explicit closed / filled / expired posting notice
  const closedRegex =
    /\b(?:no\s+longer\s+accepting\s+applications|closed\s+for\s+applications|this\s+(?:job|role|position|posting|requisition)\s+(?:has\s+been\s+filled|is\s+(?:closed|expired|no\s+longer\s+(?:open|available|active)))|applications?\s+(?:are|is)\s+(?:now\s+)?closed|job\s+(?:not\s+found|has\s+expired)|posting\s+has\s+closed|requisition\s+closed)\b/i;
  const closedMatch = combined.match(closedRegex);

  // 2. Expired cohort / program year in Title (e.g. "[2025] Associate Product Manager - New Grad", "(2024)", "Summer 2025 Intern", "Class of 2025", "FY25")
  let expiredCohortYear = null;
  let expiredCohortLabel = '';

  const titleYearPatterns = [
    /[\[(]\s*(20[12]\d)\s*[\])]/,
    /\b(?:summer|spring|fall|autumn|winter|new\s+grad|grad|graduate|intern(?:ship)?|cohort|batch|class\s+of|university|campus)\s*[-–:/]?\s*(20[12]\d)\b/i,
    /\b(20[12]\d)\s*[-–/]?\s*(?:new\s+grad|grad|graduate|intern(?:ship)?|summer|spring|fall|autumn|winter|cohort|batch|campus|university|apm|pm\s+intern|associate)\b/i,
    /\bFY\s*['’]?(2[0-9])\b/i,
  ];

  for (const pat of titleYearPatterns) {
    const m = title.match(pat);
    if (m && m[1]) {
      const rawYr = m[1].length === 2 ? 2000 + parseInt(m[1], 10) : parseInt(m[1], 10);
      if (rawYr >= 2018 && rawYr < currentYear) {
        expiredCohortYear = rawYr;
        expiredCohortLabel = m[0].trim();
        break;
      }
      // Same-year seasonal check: e.g., Spring/Summer 2026 in Oct-Dec 2026
      if (rawYr === currentYear) {
        if (/\bspring\b/i.test(m[0]) && currentMonth >= 7) {
          expiredCohortYear = rawYr;
          expiredCohortLabel = m[0].trim();
          break;
        }
        if (/\bsummer\b/i.test(m[0]) && currentMonth >= 10) {
          expiredCohortYear = rawYr;
          expiredCohortLabel = m[0].trim();
          break;
        }
      }
    }
  }

  // Also check explicit start-date / graduating-cohort clauses in JD body (ignoring company history like "Founded in 2020")
  if (!expiredCohortYear && cleanDesc) {
    const jdCohortMatch = cleanDesc.match(
      /\b(?:start\s+date|program\s+starts?|internship\s+dates?|target\s+cohort|graduating\s+class\s+of|class\s+of)\s*[:\-–]?\s*(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+)?(?:summer|spring|fall|winter)?\s*(20[12]\d)\b/i
    );
    if (jdCohortMatch && jdCohortMatch[1]) {
      const yr = parseInt(jdCohortMatch[1], 10);
      if (yr >= 2018 && yr < currentYear) {
        expiredCohortYear = yr;
        expiredCohortLabel = jdCohortMatch[0].trim();
      }
    }
  }

  // 3. Past validThrough or explicit Application Deadline
  let validThroughIso = null;
  let deadlineExpired = false;
  const structuredValid = normalizePostingDate(job?.validThrough, now);
  if (structuredValid) {
    validThroughIso = structuredValid.isoDate;
    if (structuredValid.ageDays > 0) {
      deadlineExpired = true;
    }
  } else if (cleanDesc) {
    const deadlineMatch = cleanDesc.match(
      /\b(?:application\s+deadline|applications?\s+close(?:\s+on)?|apply\s+by|closing\s+date|valid\s+through)\s*[:\-–]?\s*(\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})/i
    );
    if (deadlineMatch && deadlineMatch[1]) {
      const parsedDeadline = normalizePostingDate(deadlineMatch[1], now);
      if (parsedDeadline) {
        validThroughIso = parsedDeadline.isoDate;
        if (parsedDeadline.ageDays > 0) {
          deadlineExpired = true;
        }
      }
    }
  }

  // 4. Verified Posted Date (from ATS field or explicit JD prose)
  let postedDate = null;
  let postedAgeDays = null;
  let postedIsApproxPlus = false;
  let postedSource = 'none';

  const structuredPosted = normalizePostingDate(job?.postedAt || job?.datePosted, now);
  if (structuredPosted && structuredPosted.ageDays >= -2) {
    postedDate = structuredPosted.isoDate;
    postedAgeDays = Math.max(0, structuredPosted.ageDays);
    postedIsApproxPlus = Boolean(structuredPosted.isApproximatePlus);
    postedSource = 'ats_field';
  } else if (cleanDesc) {
    const jdDateMatch = cleanDesc.match(
      /\b(?:date\s+posted|posted\s+on|published\s+on|posted)\s*[:\-–]?\s*(\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}|today|yesterday|\d{1,3}\+?\s*(?:days?|weeks?|wks?|months?|mos?|years?|yrs?)\s+ago)\b/i
    );
    if (jdDateMatch && jdDateMatch[1]) {
      const parsedJdDate = normalizePostingDate(jdDateMatch[1], now);
      if (parsedJdDate && parsedJdDate.ageDays >= -2) {
        postedDate = parsedJdDate.isoDate;
        postedAgeDays = Math.max(0, parsedJdDate.ageDays);
        postedIsApproxPlus = Boolean(parsedJdDate.isApproximatePlus);
        postedSource = /\bago|today|yesterday\b/i.test(jdDateMatch[1]) ? 'relative_text' : 'jd_text';
      }
    }
  }

  // 5. Discovery date check (distinct from posting date — prevents stale stored rows from masquerading as fresh)
  const parsedDiscovery = normalizePostingDate(job?.discoveredDate || job?.date, now);
  const discoveryAgeDays =
    parsedDiscovery && parsedDiscovery.ageDays >= 0 ? parsedDiscovery.ageDays : null;
  const hasFutureDate = Boolean(parsedDiscovery && parsedDiscovery.ageDays < -1);

  // Determine overall freshness status & hard-block decision
  let status = 'unknown';
  let label = postedDate ? `Posted ${postedDate}` : 'Posting date unverified';
  let staleReason = '';
  let hardBlocked = false;
  let isDiscoveryAged = false;

  if (closedMatch) {
    status = 'expired';
    label = 'Closed / Filled';
    staleReason = `Blocked: Listing indicates applications are closed or position is filled ("${closedMatch[0]}")`;
    hardBlocked = true;
  } else if (expiredCohortYear) {
    status = 'expired';
    label = `Expired · ${expiredCohortYear} cohort`;
    staleReason = `Blocked: Expired ${expiredCohortYear} cohort posting ("${expiredCohortLabel}" — target year ${expiredCohortYear} has passed)`;
    hardBlocked = true;
  } else if (deadlineExpired && validThroughIso) {
    status = 'expired';
    label = `Expired · Deadline ${validThroughIso}`;
    staleReason = `Blocked: Application deadline (${validThroughIso}) has already passed`;
    hardBlocked = true;
  } else if (postedAgeDays !== null) {
    if (postedAgeDays > maxAgeDays) {
      status = postedAgeDays >= 90 ? 'expired' : 'stale';
      label =
        postedAgeDays >= 365
          ? `Expired · ${Math.floor(postedAgeDays / 365)}y+ old`
          : `Stale · Posted ${postedAgeDays}${postedIsApproxPlus ? '+' : ''}d ago`;
      staleReason = `Blocked: Stale job posting — originally posted ${postedAgeDays}${postedIsApproxPlus ? '+' : ''} days ago (${postedDate}; max freshness window is ${maxAgeDays} days)`;
      hardBlocked = true;
    } else if (postedIsApproxPlus && postedAgeDays >= 30) {
      status = 'stale';
      label = `Aging · Posted ${postedAgeDays}+d ago`;
      staleReason = `Warning: ATS reports posting is ${postedAgeDays}+ days old — verify it is still actively hiring before applying.`;
      hardBlocked = false;
    } else if (postedAgeDays > 14) {
      status = 'aging';
      label = `Posted ${postedAgeDays}d ago`;
    } else {
      status = 'fresh';
      label = postedAgeDays === 0 ? 'Posted today' : postedAgeDays === 1 ? 'Posted 1d ago' : `Posted ${postedAgeDays}d ago`;
    }
  } else if (options.includeDiscoveryAge && discoveryAgeDays !== null && discoveryAgeDays > maxAgeDays) {
    status = 'stale';
    label = `Stale · Found ${discoveryAgeDays}d ago`;
    staleReason = `Discovered ${discoveryAgeDays} days ago with no fresh posting date — verify listing is still open.`;
    isDiscoveryAged = true;
  } else if (hasFutureDate) {
    status = 'unknown';
    label = 'Date unverified';
  }

  return {
    status, // 'fresh' | 'aging' | 'stale' | 'expired' | 'unknown'
    label,
    postedDate,
    validThrough: validThroughIso,
    ageDays: postedAgeDays,
    discoveryAgeDays,
    postedSource,
    expiredCohortYear,
    isExpired: status === 'expired',
    isStale: status === 'stale',
    isStaleOrExpired: status === 'expired' || status === 'stale',
    isDiscoveryAged,
    hardBlocked,
    staleReason,
  };
}

export function evaluateHardEligibility(job, profile, options = {}) {
  const title = String(job?.title || '');
  const titleLower = title.toLowerCase();
  const locRaw = String(job?.location || '').trim();
  const locLower = locRaw.toLowerCase();
  const cleanDesc = decodeAndStripHtml(String(job?.description || ''));
  const descLower = cleanDesc.toLowerCase();
  const fullText = `${titleLower} ${locLower} ${descLower}`;

  const targetCities = Array.isArray(profile?.target_cities)
    ? profile.target_cities.map((c) => String(c || '').trim()).filter(Boolean)
    : [];
  const preferredRegions = Array.isArray(profile?.relocation_preference?.preferred_regions)
    ? profile.relocation_preference.preferred_regions.map((r) => String(r || '').trim().toLowerCase()).filter(Boolean)
    : [];
  const hasIntlPreferredRegion = preferredRegions.some((r) =>
    /\b(global|worldwide|us|usa|uk|europe|eu|uae|dubai|singapore|canada|australia|international|abroad)\b/i.test(
      r
    )
  );
  const rawScope = profile?.geo_scope;
  const openToRelocation =
    rawScope === 'relocate_india' || rawScope === 'global_remote'
      ? true
      : rawScope === 'target_cities_only' || rawScope === 'target_cities_and_india_remote'
      ? false
      : Boolean(profile?.open_to_relocation);
  const effectiveScope =
    rawScope ||
    (openToRelocation
      ? hasIntlPreferredRegion
        ? 'global_remote'
        : 'relocate_india'
      : 'target_cities_and_india_remote');
  const restrictForeignWithoutVisaOrIntl = effectiveScope !== 'global_remote';
  const candidateYears = profile?.experience_years ?? 0;

  const targetTokens = new Set();
  for (const city of targetCities) {
    const c = String(city || '').trim().toLowerCase();
    if (!c) continue;
    targetTokens.add(c);
    const aliases = CITY_ALIAS_MAP[c];
    if (aliases) {
      for (const a of aliases) targetTokens.add(a);
    }
  }
  const targetTokenArr = Array.from(targetTokens);
  const locMatchesTargetHub = targetTokenArr.some((t) => hasWholeWord(locLower, t));
  const descMatchesTargetHub = targetTokenArr.some((t) => hasWholeWord(descLower, t));

  const locIndicatesIndia =
    /\b(india|hyderabad|hyd|telangana|bengaluru|bangalore|mumbai|delhi|ncr|gurugram|gurgaon|noida|pune|chennai|kolkata|pan[\s-]?india)\b/i.test(
      locLower
    ) || /,\s*in$/i.test(locRaw);

  const descIndicatesIndiaRemote =
    /\b(remote\s*(?:in|from|within|across|:|-|–)?\s*india|india\s*(?:remote|only)|based\s+in\s+india|pan[\s-]?india|anywhere\s+in\s+india|remote\s*\(india\)|work\s+from\s+anywhere\s+in\s+india)\b/i.test(
      descLower
    );
  const descIndicatesGlobalRemote =
    /\b(work\s+from\s+anywhere|anywhere\s+in\s+the\s+world|worldwide\s+remote|remote\s*(?:worldwide|globally|anywhere)|global\s+remote|100%\s+remote\s+worldwide|distributed\s+team\s+globally)\b/i.test(
      descLower
    );
  const locSaysRemote = /\b(remote|worldwide|global|anywhere|work\s+from\s+home|wfh)\b/i.test(
    locLower
  );
  const isVaguePortalLoc =
    !locLower ||
    /^(not specified|direct career portal|flexible|on-?site|hybrid|remote\s*\/\s*hybrid|hybrid\s*\/\s*on-?site)$/i.test(
      locLower
    );

  const reasons = [];

  // 1. Work authorization / no-sponsorship / US-citizenship / STEM OPT / German Werkstudent check across FULL text
  const noSponsorPattern =
    /\b(?:do\s+not|don['’]?t|does\s+not|doesn['’]?t|will\s+not|won['’]?t|unable\s+to|cannot|can['’]?t|not|no|without)\s+(?:currently\s+)?(?:require|provide|offer|support|sponsor|participate\s+in)(?:\s+(?:current|or|future|employer|visa|work))*\s*(?:sponsor(?:ship|ing)?|stem[\s-]?opt|visa)\b/i;
  const usWorkAuthPattern =
    /\b(?:stem[\s-]?opt|opt[\s/]?cpt|h-?1b|tn\s+visa|w-?2\s+only|no\s+c2c|e-?verify|i-?9\s+(?:form|verification|eligibility)|security\s+clearance|u\.?s\.?\s+citizens?\s+only|us\s+permanent\s+residents?\s+only|green\s+card\s+holders?\s+only|u\.?s\.?\s+work\s+authoriz(?:ation|ed)|authorized\s+to\s+work\s+in\s+the\s+(?:united\s+states|u\.?s\.?a?\.?|uk|united\s+kingdom|canada|european\s+union|eu|australia|germany)|legally\s+authorized\s+to\s+work\s+in\s+the\s+(?:united\s+states|u\.?s\.?a?\.?|uk|eu|canada|germany)|werkstudent(?:in|:in|\*in)?|working\s+student\s+in\s+germany|immatrikuliert)\b/i;

  let workAuthBlocked = false;
  if (noSponsorPattern.test(fullText) || usWorkAuthPattern.test(fullText)) {
    const isPureIndiaPosting =
      (locMatchesTargetHub || locIndicatesIndia) &&
      !/\b(stem[\s-]?opt|h-?1b|u\.?s\.?|united\s+states|uk|european\s+union|canada|australia|werkstudent)\b/i.test(
        fullText
      );
    if (!isPureIndiaPosting) {
      workAuthBlocked = true;
      reasons.push(
        'Blocked: Requires US/EU/foreign work authorization, local student enrollment, or states no visa/STEM OPT sponsorship'
      );
    }
  }

  // 2. Geographic / Foreign Country Suffix / Fake-Remote / Strict Allowlist Target Hub Check
  let geoBlocked = false;

  // Catch ISO 2-letter foreign country suffixes like "Largo, US", "Silver Spring, US", "London, GB", "Berlin, DE", "Toronto, CA"
  const foreignCountryCodeSuffixPattern =
    /(?:,\s*|\b-\s*|\()(?:us|usa|uk|gb|de|fr|nl|es|it|ch|se|no|dk|fi|pl|at|be|ie|pt|ca|au|nz|sg|ae|jp|kr|cn|br|mx|il|za)(?:\)|\s*$)/i;

  const foreignRemoteLocPattern =
    /\b(?:us[\s-]*only|u\.?s\.?[\s-]*only|usa[\s-]*only|united\s+states|north\s+america|americas|latam|latin\s+america|emea|europe(?:\s*\/\s*global|\s+only)?|eu[\s-]*only|uk[\s-]*only|united\s+kingdom|canada(?:\s+only)?|australia|germany|france|netherlands|spain|ireland|sweden|switzerland|pst|est|cst|mst|cet|bst)\b/i;

  // US 2-letter state codes after comma or space-separated after major US city/state formats
  const usStateLocPattern =
    /(?:,\s*|\b(?:in|at)\s+[a-z\s]+,\s*)(?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc)\b/i;

  // Title-embedded non-target location (e.g. "Associate Product Manager at ATCC in Gaithersburg, Maryland" or "Werkstudent:in")
  const titleMentionsForeignLoc =
    /\b(?:maryland|virginia|california|texas|new\s+york|washington|seattle|boston|chicago|london|berlin|munich|germany|toronto|canada|sydney|australia|united\s+states|u\.?s\.?a?\.?|uk|eu|werkstudent)\b/i.test(
      titleLower
    );

  const explicitNonTargetCityInLoc = KNOWN_NON_TARGET_LOCATIONS.find(
    (c) =>
      !targetTokenArr.includes(c) &&
      !(
        effectiveScope === 'relocate_india' &&
        /^(?:india|hyderabad|hyd|telangana|secunderabad|bengaluru|bangalore|blr|mumbai|bombay|pune|delhi|new\s+delhi|ncr|gurugram|gurgaon|noida|chennai|kolkata|calcutta|ahmedabad|kochi|jaipur|chandigarh|indore)$/i.test(
          c
        )
      ) &&
      hasWholeWord(locLower, c)
  );

  const hasExplicitForeignLocMarker =
    foreignCountryCodeSuffixPattern.test(locRaw) ||
    foreignRemoteLocPattern.test(locLower) ||
    usStateLocPattern.test(locRaw) ||
    usStateLocPattern.test(title) ||
    titleMentionsForeignLoc ||
    Boolean(explicitNonTargetCityInLoc);

  if (hasExplicitForeignLocMarker && !locMatchesTargetHub && (!openToRelocation || restrictForeignWithoutVisaOrIntl)) {
    geoBlocked = true;
    reasons.push(
      `Blocked: Location "${locRaw || title}" is outside allowed region (${
        targetCities.length > 0 ? targetCities.join(', ') : effectiveScope
      })`
    );
  }

  // Detect "Remote, but strong preference for NYC/Seattle/SF/US/UK/EU" or residency/travel locks in JD
  const metroPrefRegex =
    /(?:strong\s+preference\s+for\s+(?:candidates|applicants)|prefer\s+(?:candidates|applicants)|prioritize\s+applicants\s+who\s+live|concentrated\s+in\s+(?:those|these|the)\s+areas|must\s+(?:reside|live|be\s+based|be\s+located)\s+in|candidates\s+(?:must\s+be\s+)?(?:based|located)\s+in|hiring\s+(?:only|exclusively)\s+in|only\s+(?:open|accepting\s+applications)\s+(?:to|from)\s+(?:candidates|applicants|residents)\s+(?:in|from)|travel\s+(?:to|for)\s+(?:an?\s+)?in-person|quarterly\s+in-person|in-person\s+collaboration)/gi;

  // Note: Only exempt if `locMatchesTargetHub` is explicitly true (never let an incidental word in `desc` bypass a remote/foreign lock)
  if (!geoBlocked && !locMatchesTargetHub && (!openToRelocation || restrictForeignWithoutVisaOrIntl)) {
    const prefMatches = [...descLower.matchAll(metroPrefRegex)];
    for (const pm of prefMatches) {
      const idx = pm.index ?? 0;
      const snippet = descLower.slice(Math.max(0, idx - 120), Math.min(descLower.length, idx + 220));
      const mentionsTargetOrIndia =
        targetTokenArr.some((t) => hasWholeWord(snippet, t)) || /\bindia\b/i.test(snippet);
      const mentionsForeignArea =
        /\b(?:new york|nyc|san francisco|bay area|seattle|austin|boston|chicago|los angeles|washington|maryland|virginia|london|berlin|amsterdam|paris|toronto|dublin|zurich|sydney|melbourne|united states|u\.?s\.?a?\.?|north america|americas|europe|eu|uk|emea|canada|areas|those|these)\b/i.test(
          snippet
        ) ||
        usStateLocPattern.test(snippet) ||
        /\bin-person|quarterly\b/i.test(pm[0]);

      if (mentionsForeignArea && !mentionsTargetOrIndia) {
        geoBlocked = true;
        reasons.push(
          'Blocked: JD enforces foreign metro/residency preference or periodic in-person travel outside target hubs'
        );
        break;
      }
    }
  }

  // Catch hidden JD-body on-site / hybrid office locks in non-target Indian or global cities
  // (e.g. listing header claims "Remote" or "India", while JD body says "Hybrid 3 days/week from our Mumbai office")
  if (!geoBlocked && !locMatchesTargetHub && !openToRelocation) {
    const hiddenOfficeRegex =
      /\b(?:(?:on[\s-]?site|onsite|hybrid|in[\s-]?office|work\s+from\s+office|wfo)\b[^.!;\n]{0,85}|\d(?:\s*[-–to]+\s*\d)?\s*days?(?:\/|\s*per\s*|\s*a\s*)?(?:week|wk)\s+(?:in[\s-]?office|on[\s-]?site|from\s+(?:our|the)\s+office)[^.!;\n]{0,65}|from\s+our\s+[a-z\s]{2,30}\s+office)\b/gi;
    for (const hm of descLower.matchAll(hiddenOfficeRegex)) {
      const idx = hm.index ?? 0;
      const snippet = descLower.slice(Math.max(0, idx - 60), Math.min(descLower.length, idx + hm[0].length + 80));
      const snippetHasTarget = targetTokenArr.some((t) => hasWholeWord(snippet, t));
      if (snippetHasTarget) continue;
      const lockedNonTargetCity = KNOWN_NON_TARGET_LOCATIONS.find(
        (c) => !targetTokenArr.includes(c) && hasWholeWord(snippet, c)
      );
      if (lockedNonTargetCity) {
        geoBlocked = true;
        reasons.push(
          `Blocked: JD body requires on-site/hybrid presence in "${lockedNonTargetCity}" (outside ${targetCities.join(', ')})`
        );
        break;
      }
    }
  }

  // Catch US-only timezone / remote-(US) / 401(k)-without-global markers in JD
  if (!geoBlocked && !locMatchesTargetHub && (!openToRelocation || restrictForeignWithoutVisaOrIntl)) {
    const usOnlyJdMarkers =
      /\b(?:remote\s*[-–:(]+\s*(?:us|usa|u\.?s\.?|united states|north america|uk|eu|emea|germany|canada)|(?:us|north america|european|pacific|eastern)\s+time\s*zones?\s+only|(?:pst|est|cst|mst|cet)\s+working\s+hours\s+only|united\s+states\s+only|must\s+be\s+located\s+in\s+the\s+(?:us|united\s+states|uk|eu|germany|canada))\b/i;
    const usBenefitsOnly =
      /\b401\s*\(?k\)?\b|\bhealth,?\s*dental,?\s*(?:and\s+)?vision\b|\bw-?2\s+employment\b/i.test(
        descLower
      ) &&
      !descIndicatesIndiaRemote &&
      !descIndicatesGlobalRemote &&
      !locIndicatesIndia &&
      !descMatchesTargetHub;

    if (usOnlyJdMarkers.test(descLower) || usBenefitsOnly) {
      geoBlocked = true;
      reasons.push(
        'Blocked: US/foreign-locked remote role (timezone, residency, or US-only benefits with no India/global track)'
      );
    }
  }

  // POSITIVE ALLOWLIST ENFORCEMENT based on configured Geo & Relocation Scope:
  if (!geoBlocked && (!openToRelocation || effectiveScope === 'relocate_india')) {
    const isVerifiedTargetHub =
      locMatchesTargetHub ||
      ((isVaguePortalLoc || locSaysRemote || locLower === 'india') && descMatchesTargetHub);

    const isCleanRemote =
      (locSaysRemote || descIndicatesIndiaRemote || descIndicatesGlobalRemote) &&
      !hasExplicitForeignLocMarker;

    const matchesIndiaRelocation =
      effectiveScope === 'relocate_india' &&
      (locIndicatesIndia || descIndicatesIndiaRemote || descMatchesTargetHub || isCleanRemote);

    const passesStrictScope =
      effectiveScope === 'target_cities_only'
        ? isVerifiedTargetHub
        : effectiveScope === 'relocate_india'
        ? isVerifiedTargetHub || matchesIndiaRelocation
        : isVerifiedTargetHub || isCleanRemote;

    if (!passesStrictScope) {
      const foreignInDesc = KNOWN_NON_TARGET_LOCATIONS.find(
        (c) => !targetTokenArr.includes(c) && hasWholeWord(descLower, c)
      );
      geoBlocked = true;
      const hubLabel = targetCities.length > 0 ? targetCities.join(', ') : 'target locations';
      reasons.push(
        effectiveScope === 'target_cities_only'
          ? `Blocked: Role is not anchored to strict target cities (${hubLabel})`
          : foreignInDesc
          ? `Blocked: Role references "${foreignInDesc}" with no ${hubLabel} or India-remote track`
          : `Blocked: Location "${locRaw || 'Unspecified'}" is outside configured hubs (${hubLabel} or India Remote)`
      );
    }
  }

  // 3. Strict Fresher / Entry-Level Seniority & Role Quality Enforcement
  const requiredYears = extractRequiredYearsStrict(fullText);
  let seniorityBlocked = false;

  if (candidateYears <= 1) {
    const hardSeniorTitle =
      /\b(senior|sr\.?|staff|principal|director|vp|vice\s+president|head\s+of|chief|architect|evp|svp|avp|manager\s+(?:ii|iii|iv|2|3|4)|ii|iii|iv)\b/i.test(
        titleLower
      );
    const matchesExactTargetTitle = (profile?.target_roles || []).some(
      (r) => String(r || '').trim().toLowerCase() === titleLower.trim()
    );
    const leadTitleBlock =
      candidateYears === 0 &&
      /\blead\b/i.test(titleLower) &&
      !matchesExactTargetTitle &&
      !/\b(associate|junior|intern|fresher|entry|trainee|graduate)\b/i.test(titleLower);

    // Block generic mid-career "Product Manager" (without Associate/Junior/Intern/APM/Entry-level/0-1 yr signal) if JD requires 2+ yrs
    const minAllowedYears = candidateYears === 0 ? 2 : candidateYears + 2;
    const yearsBlocked = requiredYears !== null && requiredYears >= minAllowedYears;
    const noFreshersBlocked =
      /\b(?:not\s+entry[- ]level|no\s+freshers|experienced\s+(?:candidates|professionals?)\s+only|proven\s+track\s+record\s+of\s+[3-9]\+?\s*years)\b/i.test(
        descLower
      );

    if (hardSeniorTitle || leadTitleBlock || yearsBlocked || noFreshersBlocked) {
      seniorityBlocked = true;
      if (yearsBlocked) {
        reasons.push(
          `Blocked: Requires ${requiredYears}+ years experience (candidate has ${candidateYears} yrs / Fresher)`
        );
      } else {
        reasons.push(
          `Blocked: Senior/Lead role "${title}" incompatible with ${profile?.experience_level || 'Fresher'} (${candidateYears} yrs)`
        );
      }
    }
  }

  // 4. Strict Listing Freshness & Expired Cohort Guardrail
  const maxJobAgeDays = Number(options?.maxAgeDays || profile?.max_job_age_days || 45);
  const freshness = evaluateListingFreshness(job, {
    now: options?.now,
    maxAgeDays: maxJobAgeDays,
  });
  const staleOrExpiredBlocked = Boolean(freshness.hardBlocked);
  if (staleOrExpiredBlocked && freshness.staleReason) {
    reasons.push(freshness.staleReason);
  }

  const eligible = !workAuthBlocked && !geoBlocked && !seniorityBlocked && !staleOrExpiredBlocked;
  const matchesTargetHub =
    !geoBlocked &&
    (locMatchesTargetHub || ((isVaguePortalLoc || locSaysRemote) && descMatchesTargetHub));
  const isIndiaAccessibleRemote =
    !workAuthBlocked &&
    !geoBlocked &&
    (descIndicatesIndiaRemote ||
      descIndicatesGlobalRemote ||
      (locSaysRemote && !hasExplicitForeignLocMarker));

  return {
    eligible,
    reasons,
    flags: {
      workAuthBlocked,
      geoBlocked,
      seniorityBlocked,
      staleOrExpiredBlocked,
      matchesTargetHub,
      isIndiaAccessibleRemote,
      hasStrictFresherBlocker: seniorityBlocked,
      requiredYears,
      descriptionLength: cleanDesc.length,
      hasThinDescription: cleanDesc.length < 180,
      freshness,
    },
  };
}
