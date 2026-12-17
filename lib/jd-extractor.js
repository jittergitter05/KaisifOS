/**
 * Shared deep Job Description (JD) clause extractor & verifier.
 * Extracts underlying clauses often hidden inside JD prose rather than listing headers:
 * - Real location, work mode (Remote / Hybrid / On-site), and listing-vs-JD mismatch detection
 * - Disclosed salary/CTC/stipend (filtering out funding/revenue/pricing noise) & floor check
 * - Experience requirements & work-authorization/relocation clauses
 * - Expected skills split into Must-Have vs Nice-to-Have, matched against candidate profile
 */

import {
  decodeAndStripHtml,
  evaluateListingFreshness,
  extractRequiredYearsStrict,
} from './eligibility.js';

const PLACEHOLDER_LOCATION_REGEX =
  /^(?:not specified|direct career portal|direct ats|flexible|remote\s*\/\s*hybrid|hybrid\s*\/\s*on-?site|india\s*\/\s*remote|remote\s*\/\s*global|remote\s*\/\s*worldwide|hyderabad\s*\/\s*india|europe\s*\/\s*global|unspecified|tbd|n\/a)$/i;

const PLACEHOLDER_SALARY_REGEX =
  /^(?:not listed|not specified|not disclosed|direct ats band|direct career page|direct workday ats|competitive|standard|standard eu package|alert feed|keka portal|darwinbox portal|as per industry|best in industry|market rate|tbd|n\/a)$/i;

const NON_COMP_CONTEXT_REGEX =
  /\b(?:funding|raised|seed\s+round|series\s+[a-f]|valuation|revenue|arr|mrr|pricing|plan|subscription|tier|customers|users|downloads|volume|market\s+cap|backed\s+by|budget\s+of|ad\s+spend|manage\s+(?:a\s+)?budget|portfolio\s+of|aum|gm[vp]|transaction\s+volume)\b/i;

const INDIA_CITIES = [
  { label: 'Hyderabad, India', aliases: ['hyderabad', 'secunderabad', 'gachibowli', 'hitec city', 'hitech city', 'madhapur', 'kondapur', 'jubilee hills', 'banjara hills', 'financial district'] },
  { label: 'Bengaluru, India', aliases: ['bengaluru', 'bangalore', 'whitefield', 'koramangala', 'hsr layout', 'indiranagar'] },
  { label: 'Mumbai, India', aliases: ['mumbai', 'navi mumbai', 'thane', 'powai', 'bkc', 'bandra'] },
  { label: 'Pune, India', aliases: ['pune', 'hinjewadi', 'kharadi', 'baner'] },
  { label: 'Delhi NCR, India', aliases: ['delhi ncr', 'new delhi', 'delhi', 'gurugram', 'gurgaon', 'noida'] },
  { label: 'Chennai, India', aliases: ['chennai', 'omr chennai', 'guindy'] },
  { label: 'Kolkata, India', aliases: ['kolkata', 'salt lake'] },
  { label: 'Ahmedabad, India', aliases: ['ahmedabad'] },
  { label: 'Jaipur, India', aliases: ['jaipur'] },
  { label: 'Kochi, India', aliases: ['kochi', 'cochin'] },
];

const GLOBAL_HUBS = [
  { label: 'San Francisco Bay Area, US', aliases: ['san francisco', 'bay area', 'palo alto', 'mountain view', 'menlo park', 'san jose', 'sunnyvale'] },
  { label: 'New York, US', aliases: ['new york', 'nyc', 'manhattan', 'brooklyn'] },
  { label: 'Seattle, US', aliases: ['seattle', 'bellevue'] },
  { label: 'Austin, US', aliases: ['austin'] },
  { label: 'Boston, US', aliases: ['boston', 'cambridge, ma'] },
  { label: 'Chicago, US', aliases: ['chicago'] },
  { label: 'Los Angeles, US', aliases: ['los angeles'] },
  { label: 'London, UK', aliases: ['london'] },
  { label: 'Berlin, Germany', aliases: ['berlin'] },
  { label: 'Munich, Germany', aliases: ['munich'] },
  { label: 'Amsterdam, Netherlands', aliases: ['amsterdam'] },
  { label: 'Paris, France', aliases: ['paris'] },
  { label: 'Toronto, Canada', aliases: ['toronto'] },
  { label: 'Dublin, Ireland', aliases: ['dublin'] },
  { label: 'Singapore', aliases: ['singapore'] },
  { label: 'Dubai, UAE', aliases: ['dubai', 'abu dhabi'] },
  { label: 'Sydney, Australia', aliases: ['sydney', 'melbourne'] },
  { label: 'United States', aliases: ['united states', 'u.s. only', 'us-only', 'usa only'] },
  { label: 'United Kingdom', aliases: ['united kingdom', 'uk-only', 'uk only'] },
  { label: 'Canada', aliases: ['canada only', 'canada'] },
  { label: 'Europe / EU', aliases: ['eu-only', 'europe only', 'european union'] },
];

const CANONICAL_SKILL_CATALOG = [
  // Product & Strategy
  { name: 'Product Roadmapping', aliases: ['product roadmapping', 'product roadmap', 'roadmapping', 'roadmap'] },
  { name: 'PRD / Spec Writing', aliases: ['prd', 'prds', 'product requirements document', 'product specs', 'user stories'] },
  { name: 'User Research', aliases: ['user research', 'customer discovery', 'user interviews', 'usability testing'] },
  { name: 'Agile / Scrum', aliases: ['agile', 'scrum', 'sprint planning', 'kanban'] },
  { name: 'Wireframing', aliases: ['wireframing', 'wireframes', 'prototyping', 'mockups'] },
  { name: 'Product Analytics', aliases: ['product analytics', 'funnel analysis', 'cohort analysis', 'retention analysis'] },
  { name: 'B2B SaaS', aliases: ['b2b saas', 'saas'] },
  { name: 'PLG / Growth', aliases: ['product-led growth', 'plg', 'growth loops', 'activation funnel'] },
  // Growth & Marketing
  { name: 'GTM Strategy', aliases: ['gtm strategy', 'go-to-market', 'go to market', 'gtm'] },
  { name: 'SEO', aliases: ['seo', 'search engine optimization', 'technical seo', 'organic search'] },
  { name: 'SEM / Paid Ads', aliases: ['sem', 'paid acquisition', 'performance marketing', 'google ads', 'meta ads', 'paid media'] },
  { name: 'Content Marketing', aliases: ['content marketing', 'content strategy', 'copywriting', 'editorial strategy'] },
  { name: 'Lifecycle / Email Marketing', aliases: ['lifecycle marketing', 'email marketing', 'crm campaigns', 'marketing automation', 'drip campaigns'] },
  { name: 'A/B Testing', aliases: ['a/b testing', 'ab testing', 'experimentation', 'split testing', 'cro', 'conversion rate optimization'] },
  { name: 'Competitive Analysis', aliases: ['competitive analysis', 'market research', 'competitor benchmarking'] },
  { name: 'Social Media / Community', aliases: ['social media', 'community management', 'influencer marketing'] },
  // Analytics & BI Tools
  { name: 'SQL', aliases: ['sql', 'postgresql', 'mysql', 'snowflake sql', 'tsql'] },
  { name: 'GA4', aliases: ['ga4', 'google analytics 4', 'google analytics'] },
  { name: 'Google Search Console', aliases: ['google search console', 'gsc'] },
  { name: 'Mixpanel', aliases: ['mixpanel'] },
  { name: 'Amplitude', aliases: ['amplitude'] },
  { name: 'PostHog', aliases: ['posthog'] },
  { name: 'Tableau', aliases: ['tableau'] },
  { name: 'Power BI', aliases: ['power bi', 'powerbi'] },
  { name: 'Looker', aliases: ['looker', 'looker studio'] },
  { name: 'Excel / Sheets', aliases: ['excel', 'google sheets', 'spreadsheets', 'pivot tables'] },
  { name: 'BigQuery', aliases: ['bigquery'] },
  { name: 'Snowflake', aliases: ['snowflake'] },
  { name: 'dbt', aliases: ['dbt'] },
  // Marketing / PM Tooling
  { name: 'Figma', aliases: ['figma'] },
  { name: 'Jira', aliases: ['jira'] },
  { name: 'Linear', aliases: ['linear'] },
  { name: 'Notion', aliases: ['notion'] },
  { name: 'HubSpot', aliases: ['hubspot'] },
  { name: 'Salesforce', aliases: ['salesforce', 'sfdc'] },
  { name: 'Webflow', aliases: ['webflow'] },
  { name: 'WordPress', aliases: ['wordpress'] },
  { name: 'Ahrefs / SEMrush', aliases: ['ahrefs', 'semrush'] },
  { name: 'CleverTap / MoEngage', aliases: ['clevertap', 'moengage', 'braze', 'customer.io'] },
  // Engineering, Data & AI
  { name: 'Python', aliases: ['python', 'pandas', 'numpy', 'python eda'] },
  { name: 'TypeScript', aliases: ['typescript'] },
  { name: 'JavaScript', aliases: ['javascript', 'ecmascript'] },
  { name: 'React', aliases: ['react', 'reactjs', 'react.js'] },
  { name: 'Next.js', aliases: ['next.js', 'nextjs'] },
  { name: 'Node.js', aliases: ['node.js', 'nodejs'] },
  { name: 'PostgreSQL', aliases: ['postgresql', 'postgres'] },
  { name: 'MongoDB', aliases: ['mongodb'] },
  { name: 'Redis', aliases: ['redis'] },
  { name: 'REST APIs', aliases: ['rest api', 'rest apis', 'restful', 'api integration', 'webhooks'] },
  { name: 'GraphQL', aliases: ['graphql'] },
  { name: 'HTML / CSS', aliases: ['html', 'css', 'tailwind css', 'tailwindcss'] },
  { name: 'Git / GitHub', aliases: ['git', 'github'] },
  { name: 'AWS', aliases: ['aws', 'amazon web services'] },
  { name: 'GCP', aliases: ['gcp', 'google cloud'] },
  { name: 'Docker', aliases: ['docker'] },
  { name: 'Kubernetes', aliases: ['kubernetes', 'k8s'] },
  { name: 'Cloudflare Workers', aliases: ['cloudflare workers', 'cloudflare'] },
  { name: 'LLM / Generative AI', aliases: ['llm', 'llms', 'generative ai', 'gen ai', 'genai', 'ai agents', 'prompt engineering', 'rag'] },
  { name: 'LangChain', aliases: ['langchain'] },
  { name: 'PyTorch / ML', aliases: ['pytorch', 'tensorflow', 'scikit-learn', 'machine learning'] },
  { name: 'n8n / Zapier Automation', aliases: ['n8n', 'zapier', 'make.com', 'workflow automation'] },
];

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeToken(text, token) {
  const clean = String(token || '').trim();
  if (!clean) return false;
  return new RegExp(`(?:^|[^a-z0-9+])${escapeRegExp(clean)}(?:$|[^a-z0-9+])`, 'i').test(text);
}

function cleanSnippet(str, maxLen = 140) {
  return String(str || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractSentenceAround(text, index, maxLen = 150) {
  if (!text || index < 0) return '';
  const startBound = Math.max(0, text.lastIndexOf('.', index) + 1, text.lastIndexOf('\n', index) + 1);
  let endBound = text.length;
  const nextPeriod = text.indexOf('.', index);
  const nextNewline = text.indexOf('\n', index);
  if (nextPeriod !== -1 && nextPeriod - index < 140) endBound = Math.min(endBound, nextPeriod + 1);
  if (nextNewline !== -1 && nextNewline - index < 140) endBound = Math.min(endBound, nextNewline);
  const raw = text.slice(Math.max(startBound, index - 65), Math.min(endBound, index + 115));
  return cleanSnippet(raw, maxLen);
}

function detectHubInText(text) {
  const lower = String(text || '').toLowerCase();
  for (const hub of INDIA_CITIES) {
    if (hub.aliases.some((a) => hasWholeToken(lower, a))) {
      return { label: hub.label, isIndia: true };
    }
  }
  for (const hub of GLOBAL_HUBS) {
    if (hub.aliases.some((a) => hasWholeToken(lower, a))) {
      return { label: hub.label, isIndia: false };
    }
  }
  if (/\b(?:pan[\s-]?india|anywhere\s+in\s+india|remote\s*(?:in|from|across|\()?\s*india|india\s+remote)\b/i.test(lower)) {
    return { label: 'India Remote', isIndia: true };
  }
  return null;
}

function extractWorkModeAndLocation(listingLoc, cleanDesc, targetCities = []) {
  const locRaw = String(listingLoc || '').trim();
  const locLower = locRaw.toLowerCase();
  const desc = String(cleanDesc || '');
  const descLower = desc.toLowerCase();

  let workMode = 'Unspecified';
  let workModeDetail = '';
  let locationEvidence = '';

  const hybridMatch = desc.match(
    /\b(hybrid(?:\s*(?:model|role|work|schedule|setup))?(?:\s*[-–:(]?\s*\d(?:\s*[-–to]+\s*\d)?\s*days?(?:\/|\s*per\s*|\s*a\s*)?(?:week|wk)\b[^.!;\n]{0,45})?|\d(?:\s*[-–to]+\s*\d)?\s*days?(?:\/|\s*per\s*|\s*a\s*)?(?:week|wk)\s+(?:in[\s-]?office|on[\s-]?site|from\s+(?:our|the)\s+office))\b/i
  );
  const onsiteMatch = desc.match(
    /\b(on[\s-]?site(?:\s+(?:only|role|position|in\s+[a-z\s]{2,25}))?|work\s+from\s+office|wfo|in[\s-]?office\s+(?:only|role|position|5\s*days)|in[\s-]?person\s+(?:role|position))\b/i
  );
  const remoteMatch = desc.match(
    /\b(100%\s*remote|fully\s+remote|remote[\s-]?first|work\s+from\s+(?:home|anywhere)|wfh|remote\s*(?:in|within|across|from|\()?\s*(?:india|worldwide|global|anywhere|us|uk|eu|europe|north america)?\)?)\b/i
  );

  if (hybridMatch) {
    workMode = 'Hybrid';
    const cadence = hybridMatch[0].match(/\d(?:\s*[-–to]+\s*\d)?\s*days?(?:\/|\s*per\s*|\s*a\s*)?(?:week|wk)/i);
    if (cadence) workModeDetail = cadence[0].replace(/\s+/g, ' ');
    locationEvidence = extractSentenceAround(desc, hybridMatch.index ?? 0);
  } else if (onsiteMatch) {
    workMode = 'On-site';
    locationEvidence = extractSentenceAround(desc, onsiteMatch.index ?? 0);
  } else if (remoteMatch) {
    workMode = 'Remote';
    locationEvidence = extractSentenceAround(desc, remoteMatch.index ?? 0);
  } else if (/\bhybrid\b/i.test(locLower)) {
    workMode = 'Hybrid';
  } else if (/\bon[\s-]?site|wfo\b/i.test(locLower)) {
    workMode = 'On-site';
  } else if (/\bremote|wfh|worldwide|anywhere\b/i.test(locLower)) {
    workMode = 'Remote';
  }

  // Extract explicit JD location clauses (e.g. "Location: Hyderabad", "from our Bengaluru office", "based in Mumbai")
  let jdDetectedHub = null;
  let jdDetectedClauseText = '';

  const explicitLocPatterns = [
    /(?:work\s+|job\s+|office\s+)?location\s*[:\-–]\s*([^\n.;|]{3,75})/gi,
    /(?:based|located|headquartered\s+for\s+this\s+role|working|reporting)\s+(?:in|out\s+of|from)\s+(?:our\s+)?([a-z][a-z\s,/-]{2,55})(?:\s+office)?/gi,
    /(?:on[\s-]?site|hybrid|in[\s-]?office|work\s+from\s+office)\s+(?:in|at|from)\s+(?:our\s+)?([a-z][a-z\s,/-]{2,55})/gi,
    /from\s+our\s+([a-z][a-z\s,/-]{2,45})\s+office/gi,
    /\bremote\s*(?:\(|[-–:]\s*|\s+in\s+|\s+within\s+)(india|us|usa|united states|uk|united kingdom|eu|europe|canada|worldwide|global|anywhere)\b/gi,
  ];

  for (const pat of explicitLocPatterns) {
    for (const m of desc.matchAll(pat)) {
      const candidatePhrase = cleanSnippet(m[1] || m[0], 75);
      const hub = detectHubInText(candidatePhrase);
      if (hub) {
        jdDetectedHub = hub;
        jdDetectedClauseText = extractSentenceAround(desc, m.index ?? 0);
        break;
      }
      if (/\b(worldwide|global|anywhere)\b/i.test(candidatePhrase)) {
        jdDetectedHub = { label: 'Global Remote', isIndia: true };
        jdDetectedClauseText = extractSentenceAround(desc, m.index ?? 0);
        break;
      }
    }
    if (jdDetectedHub) break;
  }

  if (!locationEvidence && jdDetectedClauseText) {
    locationEvidence = jdDetectedClauseText;
  }

  const listingHub = detectHubInText(locRaw);
  const listingIsVague = !locRaw || PLACEHOLDER_LOCATION_REGEX.test(locRaw);
  const listingClaimsRemote = /\b(remote|wfh|worldwide|anywhere)\b/i.test(locLower) && !/\bhybrid\b/i.test(locLower);

  let verifiedLocation = locRaw || 'Unspecified';
  if (jdDetectedHub) {
    if (listingIsVague || listingClaimsRemote || !listingHub) {
      verifiedLocation = jdDetectedHub.label;
    } else if (listingHub.label !== jdDetectedHub.label) {
      // JD clause overrides listing header when JD explicitly locks a physical office / different hub
      verifiedLocation = jdDetectedHub.label;
    } else {
      verifiedLocation = listingHub.label;
    }
  } else if (listingHub) {
    verifiedLocation = listingHub.label;
  } else if (workMode === 'Remote' && listingIsVague) {
    verifiedLocation = /\bindia\b/i.test(descLower) ? 'India Remote' : 'Remote';
  }

  // Append work mode cleanly if not already in verifiedLocation
  if (workMode !== 'Unspecified' && !verifiedLocation.toLowerCase().includes(workMode.toLowerCase())) {
    const modeTag = workModeDetail ? `${workMode} · ${workModeDetail}` : workMode;
    verifiedLocation = verifiedLocation === 'Unspecified' ? modeTag : `${verifiedLocation} (${modeTag})`;
  } else if (workModeDetail && !verifiedLocation.toLowerCase().includes(workModeDetail.toLowerCase())) {
    verifiedLocation = `${verifiedLocation} (${workModeDetail})`;
  }

  // Detect listing vs JD contradiction ("Fake Remote" or hidden non-target city lock)
  const targetTokens = new Set(
    (Array.isArray(targetCities) ? targetCities : [])
      .map((c) => String(c || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const jdHubMatchesTarget = jdDetectedHub
    ? Array.from(targetTokens).some((t) => jdDetectedHub.label.toLowerCase().includes(t))
    : false;

  const fakeRemoteMismatch = listingClaimsRemote && (workMode === 'On-site' || workMode === 'Hybrid');
  const cityMismatch = Boolean(
    jdDetectedHub &&
      listingHub &&
      jdDetectedHub.label !== listingHub.label &&
      !jdDetectedHub.label.includes('Remote')
  );
  const hiddenForeignOrNonTargetLock = Boolean(
    listingClaimsRemote &&
      jdDetectedHub &&
      !jdDetectedHub.label.includes('Remote') &&
      !jdHubMatchesTarget
  );

  const locationMismatch = fakeRemoteMismatch || cityMismatch || hiddenForeignOrNonTargetLock;

  return {
    verifiedLocation,
    workMode,
    locationEvidence: locationEvidence || (listingHub ? `Listed as ${locRaw}` : ''),
    locationMismatch,
    jdDetectedHub: jdDetectedHub?.label || null,
    jdRequiresPhysicalOffice: workMode === 'On-site' || workMode === 'Hybrid',
  };
}

function extractSalaryClause(listingSalary, cleanDesc, minLpa = 8, minUsdAnnual = 30000) {
  const rawList = String(listingSalary || '').trim();
  const hasRealListingSalary =
    Boolean(rawList) && !PLACEHOLDER_SALARY_REGEX.test(rawList) && /\d/.test(rawList);
  const desc = String(cleanDesc || '');

  const searchTargets = [];
  if (desc && /\d/.test(desc)) searchTargets.push({ text: desc, fromDesc: true });
  if (hasRealListingSalary) searchTargets.push({ text: rawList, fromDesc: false });

  for (const target of searchTargets) {
    const src = target.text;

    // 1. INR LPA / Lakhs per annum (e.g. "₹10 - 15 LPA", "12-18 LPA", "CTC: 14 Lakhs per annum")
    const lpaRegex =
      /(?:(?:ctc|salary|compensation|package|pay)\s*[:\-–]?\s*)?(?:(?:₹|inr|rs\.?)\s*)?(\d+(?:\.\d+)?)\s*(?:[-–to]+\s*(?:(?:₹|inr|rs\.?)\s*)?(\d+(?:\.\d+)?))?\s*(?:lpa|lakhs?\s*(?:per\s+annum|p\.?a\.?|\/\s*yr|\/\s*year))\b/gi;
    for (const m of src.matchAll(lpaRegex)) {
      const idx = m.index ?? 0;
      if (target.fromDesc) {
        const win = src.slice(Math.max(0, idx - 45), Math.min(src.length, idx + m[0].length + 45));
        if (NON_COMP_CONTEXT_REGEX.test(win)) continue;
      }
      const low = parseFloat(m[1]);
      const high = m[2] ? parseFloat(m[2]) : low;
      if (low >= 1 && low <= 200 && high >= low && high <= 250) {
        const avg = (low + high) / 2;
        const formatted = high > low ? `₹${low}–${high} LPA` : `₹${low} LPA`;
        return {
          verifiedSalary: formatted,
          salaryEvidence: target.fromDesc ? extractSentenceAround(src, idx) : `Listed pay: ${rawList}`,
          meetsSalaryFloor: avg >= minLpa ? 'yes' : 'no',
          annualLpaEstimate: Number(avg.toFixed(1)),
          annualUsdEstimate: null,
        };
      }
    }

    // 2. INR Stipend / Monthly / Full Annual (e.g. "₹45,000/month", "₹40,000 - ₹60,000 per month", "₹12,00,000 - ₹15,00,000")
    const inrRegex =
      /(?:₹|inr\s*|rs\.?\s*)(\d+(?:,\d{2,3})*(?:\.\d+)?)\s*(k|lakh|lakhs|cr|crore|m|million)?(?:\s*[-–to]+\s*(?:₹|inr\s*|rs\.?\s*)?(\d+(?:,\d{2,3})*(?:\.\d+)?)\s*(k|lakh|lakhs)?)?\s*(\/\s*(?:mo|month|mth|yr|year|annum)|per\s+(?:month|annum|year)|p\.?m\.?|p\.?a\.?)?/gi;
    for (const m of src.matchAll(inrRegex)) {
      const unit1 = (m[2] || '').toLowerCase();
      if (unit1 === 'cr' || unit1 === 'crore' || unit1 === 'm' || unit1 === 'million') continue;
      const idx = m.index ?? 0;
      if (target.fromDesc) {
        const win = src.slice(Math.max(0, idx - 48), Math.min(src.length, idx + m[0].length + 48));
        if (NON_COMP_CONTEXT_REGEX.test(win)) continue;
      }
      const scale = (rawNumStr, u) => {
        let v = parseFloat(rawNumStr.replace(/,/g, ''));
        if (u === 'k') v *= 1000;
        else if (u.startsWith('lakh')) v *= 100000;
        return v;
      };
      const v1 = scale(m[1], unit1);
      const unit2 = (m[4] || unit1).toLowerCase();
      const v2 = m[3] ? scale(m[3], unit2) : v1;
      const cadence = (m[5] || '').toLowerCase();
      const isMonthly = /mo|month|mth|p\.?m/.test(cadence) || (v1 >= 5000 && v1 <= 200000 && /stipend|per\s*month|monthly/i.test(src.slice(Math.max(0, idx - 35), idx + m[0].length + 25)));
      const annualLow = isMonthly ? v1 * 12 : v1;
      const annualHigh = isMonthly ? v2 * 12 : v2;
      const lpaLow = annualLow >= 100000 ? annualLow / 100000 : isMonthly ? (v1 * 12) / 100000 : 0;
      const lpaHigh = annualHigh >= 100000 ? annualHigh / 100000 : isMonthly ? (v2 * 12) / 100000 : 0;
      if (lpaLow >= 0.2 && lpaLow <= 200) {
        const avgLpa = (lpaLow + lpaHigh) / 2;
        const formatted = isMonthly
          ? `${cleanSnippet(m[0], 40)} (~₹${avgLpa.toFixed(1)} LPA)`
          : lpaHigh > lpaLow
          ? `₹${lpaLow.toFixed(1)}–${lpaHigh.toFixed(1)} LPA`
          : `₹${lpaLow.toFixed(1)} LPA`;
        return {
          verifiedSalary: formatted,
          salaryEvidence: target.fromDesc ? extractSentenceAround(src, idx) : `Listed pay: ${rawList}`,
          meetsSalaryFloor: avgLpa >= minLpa ? 'yes' : 'no',
          annualLpaEstimate: Number(avgLpa.toFixed(1)),
          annualUsdEstimate: null,
        };
      }
    }

    // 2b. Prefix-less INR monthly stipends / salaries (e.g. "15,000/month stipend", "20k pm", "Stipend: 18,000 per month")
    const bareMonthlyRegex =
      /(?:(?:stipend|salary|pay|compensation|remuneration)\s*[:\-–]?\s*)?(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k)?(?:\s*[-–to]+\s*(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k)?)?\s*(?:\/\s*(?:mo|month|mth)|per\s+month|monthly|\bp\.?m\.?\b)(?:\s*stipend)?/gi;
    for (const m of src.matchAll(bareMonthlyRegex)) {
      const idx = m.index ?? 0;
      const beforeWin = src.slice(Math.max(0, idx - 8), idx);
      // Skip USD/EUR/GBP expressions handled next
      if (/[$€£]\s*$|\b(?:usd|eur|gbp)\s*$/i.test(beforeWin)) continue;
      if (target.fromDesc) {
        const win = src.slice(Math.max(0, idx - 48), Math.min(src.length, idx + m[0].length + 48));
        if (NON_COMP_CONTEXT_REGEX.test(win)) continue;
      }
      const scaleBare = (rawNumStr, u) => {
        let v = parseFloat(rawNumStr.replace(/,/g, ''));
        if ((u || '').toLowerCase() === 'k') v *= 1000;
        return v;
      };
      const v1 = scaleBare(m[1], m[2]);
      const v2 = m[3] ? scaleBare(m[3], m[4] || m[2]) : v1;
      // Treat sensible INR monthly compensation/stipend ranges (2,000 - 4,00,000 per month) as INR
      if (v1 >= 2000 && v1 <= 400000 && v2 >= v1 && v2 <= 500000) {
        const avgLpa = ((v1 + v2) / 2 * 12) / 100000;
        return {
          verifiedSalary: `${cleanSnippet(m[0], 40)} (~₹${avgLpa.toFixed(1)} LPA)`,
          salaryEvidence: target.fromDesc ? extractSentenceAround(src, idx) : `Listed pay: ${rawList}`,
          meetsSalaryFloor: avgLpa >= minLpa ? 'yes' : 'no',
          annualLpaEstimate: Number(avgLpa.toFixed(1)),
          annualUsdEstimate: null,
        };
      }
    }

    // 3. USD / EUR / GBP Annual, Monthly, or Hourly (e.g. "$70,000 - $95,000/yr", "$90k-$120k", "€55,000", "$35/hr")
    const fxRegex =
      /(?:(\$|usd\s*)|(€|eur\s*)|(£|gbp\s*))(\d+(?:,\d{3})*(?:\.\d+)?)\s*(k|m|b|million|billion)?(?:\s*[-–to]+\s*(?:\$|usd\s*|€|eur\s*|£|gbp\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)\s*(k)?)?\s*(\/\s*(?:hr|hour|mo|month|yr|year|annum)|per\s+(?:hour|month|year|annum))?/gi;
    for (const m of src.matchAll(fxRegex)) {
      const mag = (m[5] || '').toLowerCase();
      if (mag === 'm' || mag === 'b' || mag === 'million' || mag === 'billion') continue;
      const idx = m.index ?? 0;
      if (target.fromDesc) {
        const win = src.slice(Math.max(0, idx - 48), Math.min(src.length, idx + m[0].length + 48));
        if (NON_COMP_CONTEXT_REGEX.test(win)) continue;
      }
      const isEur = Boolean(m[2]);
      const isGbp = Boolean(m[3]);
      const symbol = isGbp ? '£' : isEur ? '€' : '$';
      const fx = isGbp ? 1.26 : isEur ? 1.08 : 1;
      const cadence = (m[8] || '').toLowerCase();
      const n1 = parseFloat(m[4].replace(/,/g, ''));
      const n2 = m[6] ? parseFloat(m[6].replace(/,/g, '')) : n1;
      const hasK1 = mag === 'k';
      const hasK2 = (m[7] || '').toLowerCase() === 'k' || (hasK1 && n2 < 500);

      // Guard against small stray numbers like "$5" or "$99/mo" with no comp keywords nearby
      const toAnnual = (n, hasK) => {
        if (/hr|hour/.test(cadence)) return n * (hasK ? 1000 : 1) * 2080;
        if (/mo|month/.test(cadence)) return (hasK || n < 100 ? n * 1000 : n) * 12;
        return hasK ? n * 1000 : n;
      };

      const a1 = toAnnual(n1, hasK1);
      const a2 = toAnnual(n2, hasK2);
      const avgUsd = ((a1 + a2) / 2) * fx;

      // Filter out trivial non-salary prices (< $8,000/yr or > $800,000/yr)
      if (avgUsd >= 8000 && avgUsd <= 800000) {
        const fmtPart = (v) =>
          v >= 1000 ? `${symbol}${Math.round(v).toLocaleString('en-US')}` : `${symbol}${v}`;
        const formatted =
          /hr|hour/.test(cadence) || /mo|month/.test(cadence)
            ? cleanSnippet(m[0], 45)
            : a2 > a1
            ? `${fmtPart(a1)} – ${fmtPart(a2)}/yr`
            : `${fmtPart(a1)}/yr`;
        return {
          verifiedSalary: formatted,
          salaryEvidence: target.fromDesc ? extractSentenceAround(src, idx) : `Listed pay: ${rawList}`,
          meetsSalaryFloor: avgUsd >= minUsdAnnual ? 'yes' : 'no',
          annualLpaEstimate: null,
          annualUsdEstimate: Math.round(avgUsd),
        };
      }
    }
  }

  return {
    verifiedSalary: hasRealListingSalary ? rawList : 'Not disclosed in JD',
    salaryEvidence: hasRealListingSalary ? `Listed pay: ${rawList}` : '',
    meetsSalaryFloor: 'unknown',
    annualLpaEstimate: null,
    annualUsdEstimate: null,
  };
}

function extractExperienceClause(title, cleanDesc) {
  const combined = `${title || ''}\n${cleanDesc || ''}`;
  const minYears = extractRequiredYearsStrict(combined);

  const rangeMatch = cleanDesc.match(
    /\b(\d{1,2})\s*(?:[-–]|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\s*(?:of\s+)?(?:[a-z/]+\s+){0,3}(?:experience|exp\.?|in\s+[a-z]+)/i
  );
  if (rangeMatch) {
    const low = parseInt(rangeMatch[1], 10);
    const high = parseInt(rangeMatch[2], 10);
    if (Number.isFinite(low) && Number.isFinite(high) && high <= 25) {
      return {
        requiredExperience: `${low}–${high} years`,
        experienceYearsMin: low,
        experienceEvidence: extractSentenceAround(cleanDesc, rangeMatch.index ?? 0),
      };
    }
  }

  const singleMatch = cleanDesc.match(
    /(?:minimum(?:\s+of)?|at\s+least|requires?|requiring|with|having)?\s*\b(\d{1,2})\+?\s*(?:years?|yrs?)\s*(?:of\s+)?(?:[a-z/]+\s+){0,3}(?:experience|exp\.?)/i
  );
  if (singleMatch && minYears !== null) {
    return {
      requiredExperience: `${minYears}+ years`,
      experienceYearsMin: minYears,
      experienceEvidence: extractSentenceAround(cleanDesc, singleMatch.index ?? 0),
    };
  }

  const fresherMatch = combined.match(
    /\b(fresher|fresh\s+graduate|entry[\s-]?level|new\s+grad|0\s*[-–to]+\s*1\s*(?:year|yr)|0\s*[-–to]+\s*2\s*(?:years|yrs)|early\s+career|intern(?:ship)?)\b/i
  );
  if (fresherMatch) {
    return {
      requiredExperience: 'Fresher / Entry-level (0–1 yrs)',
      experienceYearsMin: 0,
      experienceEvidence: cleanDesc
        ? extractSentenceAround(cleanDesc, cleanDesc.toLowerCase().indexOf(fresherMatch[1].toLowerCase()))
        : fresherMatch[1],
    };
  }

  if (minYears !== null) {
    return {
      requiredExperience: `${minYears}+ years`,
      experienceYearsMin: minYears,
      experienceEvidence: '',
    };
  }

  return {
    requiredExperience: 'Not specified in JD',
    experienceYearsMin: null,
    experienceEvidence: '',
  };
}

function extractWorkAuthClause(cleanDesc) {
  const desc = String(cleanDesc || '');
  const noSponsorMatch = desc.match(
    /\b(?:(?:do\s+not|don['’]?t|does\s+not|will\s+not|won['’]?t|unable\s+to|cannot|not|no|without)\s+(?:currently\s+)?(?:provide|offer|support|sponsor|participate\s+in)(?:\s+(?:current|or|future|employer|visa|work))*\s*(?:sponsor(?:ship|ing)?|stem[\s-]?opt|visa)|u\.?s\.?\s+citizens?\s+only|security\s+clearance|authorized\s+to\s+work\s+in\s+the\s+(?:united\s+states|u\.?s\.?a?\.?|uk|united\s+kingdom|canada|european\s+union|eu|germany|australia))\b/i
  );
  if (noSponsorMatch) {
    return {
      workAuthClause: 'Work authorization / no-sponsorship restriction in JD',
      workAuthEvidence: extractSentenceAround(desc, noSponsorMatch.index ?? 0),
    };
  }

  const reloMatch = desc.match(
    /\b(visa\s+sponsorship\s+(?:available|provided|offered|supported)|relocation\s+(?:assistance|support|package|provided|offered))\b/i
  );
  if (reloMatch) {
    return {
      workAuthClause: 'Relocation / visa support mentioned in JD',
      workAuthEvidence: extractSentenceAround(desc, reloMatch.index ?? 0),
    };
  }

  return {
    workAuthClause: 'No work-auth restrictions detected',
    workAuthEvidence: '',
  };
}

function splitJdSkillSections(cleanDesc) {
  const text = String(cleanDesc || '');
  const niceRegex =
    /\b(?:nice[\s-]+to[\s-]+haves?|preferred\s+(?:qualifications?|skills?|experience)|good[\s-]+to[\s-]+have|bonus(?:\s+points?)?|plus\s+if\s+you|ideally\s+you\s+have)\b/i;
  const reqRegex =
    /\b(?:requirements?|qualifications?|what\s+you(?:'ll|\s+will)?\s+bring|must[\s-]+haves?|required\s+skills?|skills?\s+required|who\s+you\s+are|what\s+we(?:'re|\s+are)\s+looking\s+for)\b/i;

  const niceMatch = text.match(niceRegex);
  if (niceMatch && typeof niceMatch.index === 'number') {
    const beforeNice = text.slice(0, niceMatch.index);
    const nicePart = text.slice(niceMatch.index);
    const reqMatch = beforeNice.match(reqRegex);
    const mustPart = reqMatch && typeof reqMatch.index === 'number'
      ? beforeNice.slice(reqMatch.index)
      : beforeNice;
    return { mustPart, nicePart, full: text };
  }

  const reqMatch = text.match(reqRegex);
  if (reqMatch && typeof reqMatch.index === 'number') {
    return { mustPart: text.slice(reqMatch.index), nicePart: '', full: text };
  }

  return { mustPart: text, nicePart: '', full: text };
}

function extractExpectedSkills(title, cleanDesc, profileSkills = []) {
  const combined = `${title || ''}\n${cleanDesc || ''}`;
  const { mustPart, nicePart } = splitJdSkillSections(cleanDesc || '');

  // Build combined catalog: canonical catalog + any custom candidate profile skills
  const catalog = [...CANONICAL_SKILL_CATALOG];
  const catalogNamesLower = new Set(catalog.map((c) => c.name.toLowerCase()));
  for (const ps of profileSkills || []) {
    const clean = String(ps || '').trim();
    if (!clean || clean.length < 2) continue;
    const lower = clean.toLowerCase();
    const alreadyCovered =
      catalogNamesLower.has(lower) ||
      catalog.some((entry) => entry.aliases.some((a) => a === lower));
    if (!alreadyCovered) {
      catalog.push({ name: clean, aliases: [lower] });
      catalogNamesLower.add(lower);
    }
  }

  const mustHaveSkills = [];
  const niceToHaveSkills = [];
  const otherExpected = [];

  for (const entry of catalog) {
    const inFull = entry.aliases.some((a) => hasWholeToken(combined, a));
    if (!inFull) continue;
    const inMust = entry.aliases.some((a) => hasWholeToken(mustPart, a));
    const inNice = nicePart ? entry.aliases.some((a) => hasWholeToken(nicePart, a)) : false;

    if (inMust) {
      mustHaveSkills.push(entry.name);
    } else if (inNice) {
      niceToHaveSkills.push(entry.name);
    } else {
      otherExpected.push(entry.name);
    }
  }

  const expectedSkills = Array.from(
    new Set([...mustHaveSkills, ...otherExpected, ...niceToHaveSkills])
  ).slice(0, 14);

  // Determine which expected skills match the candidate's profile
  const profileSkillLower = (profileSkills || []).map((s) => String(s || '').toLowerCase().trim()).filter(Boolean);
  const profileCorpus = profileSkillLower.join(' | ');

  const isCandidateSkill = (skillName) => {
    const entry = catalog.find((c) => c.name === skillName);
    const checkTokens = entry ? [skillName.toLowerCase(), ...entry.aliases] : [skillName.toLowerCase()];
    return checkTokens.some(
      (tok) =>
        profileSkillLower.some((ps) => ps === tok || hasWholeToken(ps, tok) || hasWholeToken(tok, ps)) ||
        hasWholeToken(profileCorpus, tok)
    );
  };

  const matchedCandidateSkills = expectedSkills.filter(isCandidateSkill).slice(0, 8);
  const missingExpectedSkills = expectedSkills.filter((s) => !isCandidateSkill(s)).slice(0, 8);

  return {
    expectedSkills,
    mustHaveSkills: mustHaveSkills.slice(0, 8),
    niceToHaveSkills: niceToHaveSkills.slice(0, 6),
    matchedCandidateSkills,
    missingExpectedSkills,
  };
}

/**
 * Extracts verified, structured JD clauses directly from the full job description body
 * and reconciles them against listing metadata and candidate profile floors.
 */
export function extractJdClauses(job, profile = {}) {
  const title = String(job?.title || '').trim();
  const listingLocation = String(job?.location || '').trim();
  const listingSalary = String(
    job?.salary ||
      (job?.salary_min
        ? `$${job.salary_min}${job.salary_max ? ` - $${job.salary_max}` : ''}`
        : '')
  ).trim();
  const cleanDesc = decodeAndStripHtml(String(job?.description || ''));

  const isStubDesc =
    cleanDesc.length < 140 ||
    /opening listed on .+ official (?:careers page|portal)|via internshala\.$/i.test(cleanDesc);
  const jdReadStatus =
    !isStubDesc && cleanDesc.length >= 350
      ? 'full_jd'
      : cleanDesc.length >= 140
      ? 'partial_jd'
      : 'listing_only';

  const locInfo = extractWorkModeAndLocation(
    listingLocation,
    cleanDesc,
    profile?.target_cities || ['Hyderabad']
  );
  const salInfo = extractSalaryClause(
    listingSalary,
    cleanDesc,
    Number(profile?.min_salary_lpa || 8),
    Number(profile?.min_salary_usd_annual || 30000)
  );
  const expInfo = extractExperienceClause(title, cleanDesc);
  const authInfo = extractWorkAuthClause(cleanDesc);
  const skillInfo = extractExpectedSkills(title, cleanDesc, profile?.skills || []);
  const freshness = evaluateListingFreshness(
    {
      title,
      description: cleanDesc,
      postedAt: job?.postedAt || job?.datePosted,
      validThrough: job?.validThrough,
      date: job?.date,
    },
    { maxAgeDays: Number(profile?.max_job_age_days || 45) }
  );

  return {
    jdReadStatus,
    jdCharCount: cleanDesc.length,
    verifiedLocation: locInfo.verifiedLocation,
    workMode: locInfo.workMode,
    locationEvidence: locInfo.locationEvidence,
    locationMismatch: locInfo.locationMismatch,
    jdDetectedHub: locInfo.jdDetectedHub,
    jdRequiresPhysicalOffice: locInfo.jdRequiresPhysicalOffice,
    verifiedSalary: salInfo.verifiedSalary,
    salaryEvidence: salInfo.salaryEvidence,
    meetsSalaryFloor: salInfo.meetsSalaryFloor,
    requiredExperience: expInfo.requiredExperience,
    experienceYearsMin: expInfo.experienceYearsMin,
    experienceEvidence: expInfo.experienceEvidence,
    workAuthClause: authInfo.workAuthClause,
    workAuthEvidence: authInfo.workAuthEvidence,
    expectedSkills: skillInfo.expectedSkills,
    mustHaveSkills: skillInfo.mustHaveSkills,
    niceToHaveSkills: skillInfo.niceToHaveSkills,
    matchedCandidateSkills: skillInfo.matchedCandidateSkills,
    missingExpectedSkills: skillInfo.missingExpectedSkills,
    postedDate: freshness.postedDate,
    validThrough: freshness.validThrough,
    freshnessStatus: freshness.status,
    freshnessLabel: freshness.label,
    ageDays: freshness.ageDays,
    isStaleOrExpired: freshness.isStaleOrExpired,
    staleReason: freshness.staleReason,
  };
}

/**
 * Merges LLM-detected JD clauses (salary_detected, location_detected, required_skills_detected,
 * location_or_visa_constraint) into the deterministic JD clause object without overwriting verified facts with placeholders.
 */
export function mergeJdClausesWithLlm(baseClauses, llmData, profile = {}) {
  const base = baseClauses || extractJdClauses({}, profile);
  if (!llmData || typeof llmData !== 'object') return base;

  const out = { ...base };

  const llmSal = String(llmData.salary_detected || '').trim();
  if (
    out.verifiedSalary === 'Not disclosed in JD' &&
    llmSal &&
    !PLACEHOLDER_SALARY_REGEX.test(llmSal) &&
    !/not\s+(?:listed|disclosed|specified|mentioned)/i.test(llmSal) &&
    /\d/.test(llmSal)
  ) {
    out.verifiedSalary = llmSal.slice(0, 80);
  }

  const llmLoc = String(llmData.location_detected || '').trim();
  if (
    (out.verifiedLocation === 'Unspecified' || PLACEHOLDER_LOCATION_REGEX.test(out.verifiedLocation)) &&
    llmLoc &&
    !PLACEHOLDER_LOCATION_REGEX.test(llmLoc)
  ) {
    out.verifiedLocation = llmLoc.slice(0, 90);
  }

  const llmConstraint = String(llmData.location_or_visa_constraint || '').trim();
  if (
    llmConstraint &&
    !/^(?:none|n\/a|no restrictions?|standard)$/i.test(llmConstraint) &&
    out.workAuthClause === 'No work-auth restrictions detected'
  ) {
    out.workAuthClause = llmConstraint.slice(0, 140);
  }

  if (Array.isArray(llmData.required_skills_detected) && llmData.required_skills_detected.length > 0) {
    const existingLower = new Set((out.expectedSkills || []).map((s) => s.toLowerCase()));
    const mergedExpected = [...(out.expectedSkills || [])];
    for (const rawSkill of llmData.required_skills_detected) {
      const sk = String(rawSkill || '').trim();
      if (!sk || sk.length < 2 || sk.length > 40) continue;
      if (!existingLower.has(sk.toLowerCase())) {
        existingLower.add(sk.toLowerCase());
        mergedExpected.push(sk);
      }
    }
    out.expectedSkills = mergedExpected.slice(0, 14);
  }

  return out;
}

/**
 * Formats a concise human-readable JD Verification summary for prompts, Discord digests, or CSV exports.
 */
export function formatJdClausesBrief(clauses) {
  if (!clauses) return '';
  const parts = [];
  if (clauses.verifiedLocation && clauses.verifiedLocation !== 'Unspecified') {
    parts.push(`Location: ${clauses.verifiedLocation}`);
  }
  if (clauses.verifiedSalary && clauses.verifiedSalary !== 'Not disclosed in JD') {
    parts.push(`Pay: ${clauses.verifiedSalary}`);
  }
  if (clauses.requiredExperience && clauses.requiredExperience !== 'Not specified in JD') {
    parts.push(`Exp: ${clauses.requiredExperience}`);
  }
  if (clauses.postedDate) {
    parts.push(`Posted: ${clauses.postedDate}`);
  }
  if (clauses.isStaleOrExpired && clauses.freshnessLabel) {
    parts.push(`Freshness: ${clauses.freshnessLabel}`);
  }
  if (Array.isArray(clauses.expectedSkills) && clauses.expectedSkills.length > 0) {
    parts.push(`Expected Skills: ${clauses.expectedSkills.slice(0, 6).join(', ')}`);
  }
  return parts.join(' | ');
}
