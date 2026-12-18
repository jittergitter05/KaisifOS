import { CandidateProfile, sanitizeProofMetrics } from './profile';
import { generateStructuredJSONWithLLM } from './llm';
import { generateFollowUpDraft } from './outreach-engine';
import { buildDeterministicRolePrepPack, type RolePrepPack } from './prep-engine';
import { extractHighSignalJdContext, stripTemplatePlaceholders, trimTrailingPeriod } from './utils';

export interface TailoredBulletItem {
  bullet: string;
  grounded_proof: string;
  jd_alignment: string;
}

export interface TailorPackResult {
  tailored_summary: string;
  tailored_bullets: TailoredBulletItem[];
  ats_keywords_matched: string[];
  ats_keywords_to_prep: string[];
  cover_note_subject: string;
  cover_note_body: string;
  followup_bump_1: string;
  followup_bump_2: string;
  engine_used: string;
}

const CANONICAL_ATS_TERMS = [
  'Product Strategy',
  'GTM Strategy',
  'Product Marketing',
  'SEO',
  'GA4',
  'SQL',
  'Python',
  'A/B Testing',
  'Funnel Analytics',
  'User Research',
  'Roadmap',
  'PRD',
  'Mixpanel',
  'Amplitude',
  'PostHog',
  'HubSpot',
  'Figma',
  'HTML / CSS',
  'Git / GitHub',
  'Next.js',
  'TypeScript',
  'React',
  'AI / LLM Workflows',
  'Stakeholder Alignment',
  'Retention',
  'Activation',
  'Pricing & Packaging',
  'Competitive Intelligence',
  'Excel',
  'Google Sheets',
  'Looker',
  'Power BI',
  'Tableau',
  'Webflow',
  'Notion',
  'Canva',
  'SEMrush',
];

function extractJdKeywords(text: string, profile: CandidateProfile): {
  matched: string[];
  toPrep: string[];
} {
  const jdLower = text.toLowerCase();
  const profileCorpus = `${(profile.skills || []).join(' ')} ${(profile.key_metrics || []).join(' ')} ${(profile.target_roles || []).join(' ')}`.toLowerCase();

  const matched: string[] = [];
  const toPrep: string[] = [];

  for (const skill of profile.skills || []) {
    if (jdLower.includes(skill.toLowerCase())) {
      matched.push(skill);
    }
  }

  for (const term of CANONICAL_ATS_TERMS) {
    const lower = term.toLowerCase();
    const inJd =
      jdLower.includes(lower) ||
      (lower === 'ai / llm workflows' && /\b(ai|llm|genai|agent)\b/i.test(jdLower));
    if (!inJd) continue;
    const inProfile =
      profileCorpus.includes(lower) ||
      (lower === 'ai / llm workflows' && /\b(ai|llm|genai)\b/i.test(profileCorpus));
    if (inProfile) {
      if (!matched.some((m) => m.toLowerCase() === lower)) matched.push(term);
    } else if (!toPrep.some((m) => m.toLowerCase() === lower)) {
      toPrep.push(term);
    }
  }

  if (matched.length === 0) {
    matched.push(...(profile.skills || []).slice(0, 5));
  }

  return {
    matched: Array.from(new Set(matched)).slice(0, 8),
    toPrep: Array.from(new Set(toPrep)).slice(0, 5),
  };
}

export function buildDeterministicTailorPack(
  job: {
    title: string;
    company: string;
    location?: string;
    reasons?: string;
    gap?: string;
    resumeAngle?: string;
    description?: string;
  },
  profile: CandidateProfile
): TailorPackResult {
  const fullContext = `${job.title} ${job.company} ${job.reasons || ''} ${job.gap || ''} ${job.resumeAngle || ''} ${job.description || ''}`;
  const { matched, toPrep } = extractJdKeywords(fullContext, profile);
  const topSkills = matched.slice(0, 4).join(', ');
  const metrics = sanitizeProofMetrics(profile.key_metrics).map((m) => trimTrailingPeriod(m));

  const bullets: TailoredBulletItem[] = metrics.slice(0, 4).map((metric, idx) => {
    const skillFocus = matched[idx % Math.max(1, matched.length)] || profile.skills?.[0] || 'Product & Growth Execution';
    return {
      bullet: `Drove ${metric.replace(/^(drove|scaled|built|delivered)\s+/i, '')}, applying ${skillFocus} to directly mirror ${job.company}'s ${job.title} priorities.`,
      grounded_proof: metric,
      jd_alignment: `${skillFocus} · ${job.title}`,
    };
  });

  if (bullets.length < 3) {
    const stackFallback = topSkills || (profile.skills || []).slice(0, 4).join(', ') || 'product discovery & analytics';
    const rawAngle = String(job.resumeAngle || '').trim();
    const isMetaCoaching = /^(?:lead|tailor|align|highlight)\s+summary\b/i.test(rawAngle);
    bullets.push({
      bullet: `Shipped end-to-end execution workflows across ${stackFallback}, translating user signals into clearer onboarding and funnel improvements for ${job.company}'s ${job.title} scope.`,
      grounded_proof: `Verified core stack: ${stackFallback}`,
      jd_alignment: !isMetaCoaching && rawAngle ? rawAngle : `${topSkills || 'Core execution'} · ${job.title}`,
    });
  }

  const bump1 = generateFollowUpDraft(job, { ...profile, key_metrics: metrics }, 1);
  const bump2 = generateFollowUpDraft(job, { ...profile, key_metrics: metrics }, 2);

  const summary = metrics[0]
    ? `${profile.experience_level} candidate targeting ${job.title} at ${job.company}, backed by ${metrics[0]}${metrics[1] ? ` and ${metrics[1]}` : ''}. Core verified stack aligned to this role: ${topSkills || (profile.skills || []).slice(0, 4).join(', ')}.`
    : `${profile.experience_level} candidate targeting ${job.title} at ${job.company}. Core verified stack aligned to this role: ${topSkills || (profile.skills || []).slice(0, 4).join(', ')}.`;

  const bulletLines: string[] = [];
  if (metrics[0]) bulletLines.push(`• ${metrics[0]}`);
  if (metrics[1]) bulletLines.push(`• ${metrics[1]}`);
  bulletLines.push(`• Hands-on fluency across ${(profile.skills || []).slice(0, 6).join(', ')}`);

  const rawAngleForCover = String(job.resumeAngle || '').trim();
  const safeThirtyDayFocus =
    rawAngleForCover && !/^(?:lead|tailor|align|highlight)\s+summary\b/i.test(rawAngleForCover)
      ? rawAngleForCover
      : `shipping measurable experiments and process improvements aligned with ${job.company}'s ${job.title} goals`;

  const coverBody = stripTemplatePlaceholders(
    `Dear ${job.company} Hiring Team,\n\nI am applying for the ${job.title} position at ${job.company}. My work sits directly at the intersection of ${topSkills || 'product strategy, growth analytics, and 0-to-1 execution'}.\n\nKey verified highlights I would bring to ${job.company}:\n${bulletLines.join('\n')}\n\nFocus for my first 30 days: ${safeThirtyDayFocus}.\n\nPortfolio & live case studies: ${profile.portfolio || 'Available on request'}\n\nBest regards,\n${profile.name}`,
    profile.name
  );

  return {
    tailored_summary: summary,
    tailored_bullets: bullets,
    ats_keywords_matched: matched,
    ats_keywords_to_prep: toPrep,
    cover_note_subject: `${job.title} @ ${job.company} — ${profile.name}`,
    cover_note_body: coverBody,
    followup_bump_1: bump1.dm,
    followup_bump_2: bump2.dm,
    engine_used: 'Deterministic Grounded Tailor Engine v1.0',
  };
}

export async function generateGroundedTailorPack(
  job: {
    title: string;
    company: string;
    location?: string;
    reasons?: string;
    gap?: string;
    resumeAngle?: string;
    description?: string;
  },
  profile: CandidateProfile
): Promise<TailorPackResult> {
  const baseline = buildDeterministicTailorPack(job, profile);
  const jdExcerpt = extractHighSignalJdContext(
    `${job.description || ''}\nMatch signals: ${job.reasons || ''}\nGap: ${job.gap || ''}\nLead Angle: ${job.resumeAngle || ''}`,
    3200
  );

  const prompt = `Tailor ATS resume bullets and a concise cover note for ${profile.name} applying to ${job.title} at ${job.company} (${job.location || 'India / Remote'}).

CRITICAL ANTI-FABRICATION & PLACEHOLDER RULES:
- NEVER invent numbers, percentages, employers, degrees, or tools not listed under VERIFIED CANDIDATE PROOF below.
- Every rewritten bullet MUST clearly trace back to a verified metric or verified skill below.
- NEVER write placeholders like [Hiring Manager Name], [Your Name], "Nothing", TBD, or N/A.

VERIFIED CANDIDATE PROOF:
- Name: ${profile.name}
- Level: ${profile.experience_level} (${profile.experience_years} yrs)
- Portfolio: ${profile.portfolio}
- Verified Quantified Metrics: ${sanitizeProofMetrics(profile.key_metrics).join(' | ') || 'None — ground strictly in verified skills below'}
- Verified Skills: ${(profile.skills || []).join(', ')}

TARGET ROLE CONTEXT:
${jdExcerpt}

Return strictly valid JSON:
{
  "tailored_summary": "2-sentence ATS-ready summary mirroring JD language using only verified candidate proof",
  "tailored_bullets": [
    {
      "bullet": "Action-verb STAR resume bullet incorporating JD terminology + exact verified metric",
      "grounded_proof": "Exact metric/skill from VERIFIED CANDIDATE PROOF",
      "jd_alignment": "Short label of which JD requirement this addresses"
    }
  ],
  "ats_keywords_matched": ["up to 8 exact JD keywords candidate genuinely has"],
  "ats_keywords_to_prep": ["up to 5 JD keywords not in profile to address honestly in interview"],
  "cover_note_subject": "Concise high-open-rate email subject",
  "cover_note_body": "160-word crisp, metric-first hiring manager cover note with portfolio link",
  "followup_bump_1": "2-sentence Day-5 polite follow-up note",
  "followup_bump_2": "2-sentence Day-11 value-add follow-up note"
}`;

  const llmRes = await generateStructuredJSONWithLLM<Partial<TailorPackResult>>(
    prompt,
    'You are an executive ATS resume strategist. Rewrite candidate proof to mirror target JD keywords with ZERO fabricated facts. Output strictly valid JSON.',
    { thinkingLevel: 'LOW' }
  );

  if (!llmRes || !llmRes.data) {
    return baseline;
  }

  const d = llmRes.data;
  const verifiedMetrics = sanitizeProofMetrics(profile.key_metrics);
  const defaultProofFallback =
    verifiedMetrics[0] ||
    (profile.skills?.length ? `Verified stack: ${profile.skills.slice(0, 3).join(', ')}` : '');
  const rawBullets = Array.isArray(d.tailored_bullets)
    ? (d.tailored_bullets as unknown[])
        .map((item) => {
          if (typeof item === 'string' && item.trim()) {
            return {
              bullet: stripTemplatePlaceholders(item.trim(), profile.name),
              grounded_proof: defaultProofFallback,
              jd_alignment: job.title,
            };
          }
          if (item && typeof item === 'object') {
            const obj = item as { bullet?: unknown; grounded_proof?: unknown; jd_alignment?: unknown };
            if (typeof obj.bullet === 'string' && obj.bullet.trim()) {
              const rawProof = stripTemplatePlaceholders(String(obj.grounded_proof || ''), profile.name);
              return {
                bullet: stripTemplatePlaceholders(obj.bullet.trim(), profile.name),
                grounded_proof: rawProof || defaultProofFallback,
                jd_alignment: String(obj.jd_alignment || job.title).trim(),
              };
            }
          }
          return null;
        })
        .filter((x): x is TailoredBulletItem => Boolean(x))
        .slice(0, 4)
    : [];

  return {
    tailored_summary:
      typeof d.tailored_summary === 'string' && d.tailored_summary.trim().length > 20
        ? stripTemplatePlaceholders(d.tailored_summary.trim(), profile.name)
        : baseline.tailored_summary,
    tailored_bullets: rawBullets.length > 0 ? rawBullets : baseline.tailored_bullets,
    ats_keywords_matched:
      Array.isArray(d.ats_keywords_matched) && d.ats_keywords_matched.length > 0
        ? d.ats_keywords_matched.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
        : baseline.ats_keywords_matched,
    ats_keywords_to_prep:
      Array.isArray(d.ats_keywords_to_prep) && d.ats_keywords_to_prep.length > 0
        ? d.ats_keywords_to_prep.map((k) => String(k).trim()).filter(Boolean).slice(0, 5)
        : baseline.ats_keywords_to_prep,
    cover_note_subject:
      typeof d.cover_note_subject === 'string' && d.cover_note_subject.trim()
        ? stripTemplatePlaceholders(d.cover_note_subject.trim(), profile.name)
        : baseline.cover_note_subject,
    cover_note_body:
      typeof d.cover_note_body === 'string' && d.cover_note_body.trim().length > 40
        ? stripTemplatePlaceholders(d.cover_note_body.trim(), profile.name)
        : baseline.cover_note_body,
    followup_bump_1:
      typeof d.followup_bump_1 === 'string' && d.followup_bump_1.trim().length > 20
        ? stripTemplatePlaceholders(d.followup_bump_1.trim(), profile.name)
        : baseline.followup_bump_1,
    followup_bump_2:
      typeof d.followup_bump_2 === 'string' && d.followup_bump_2.trim().length > 20
        ? stripTemplatePlaceholders(d.followup_bump_2.trim(), profile.name)
        : baseline.followup_bump_2,
    engine_used: llmRes.engine_used,
  };
}

export interface UnifiedApplyKitResult {
  tailored_summary: string;
  tailored_bullets: Array<{ bullet: string; grounded_metric: string; jd_keyword: string }>;
  ats_keywords_matched: string[];
  ats_keywords_to_prep: string[];
  cover_note_subject: string;
  cover_note_body: string;
  screening_questions: RolePrepPack['screening_questions'];
  followup_day5: string;
  followup_day10: string;
  engine_used: string;
}

/**
 * Unified single-call Apply Kit generator replacing concurrent twin LLM requests so
 * free OpenRouter rate limits and serverless timeouts don't drop screening or cover notes.
 */
export async function generateUnifiedApplyKitPack(
  job: {
    title: string;
    company: string;
    location?: string;
    reasons?: string;
    gap?: string;
    resumeAngle?: string;
    description?: string;
  },
  profile: CandidateProfile
): Promise<UnifiedApplyKitResult> {
  const baselineTailor = buildDeterministicTailorPack(job, profile);
  const baselinePrep = buildDeterministicRolePrepPack(job, profile);
  const verifiedMetrics = sanitizeProofMetrics(profile.key_metrics);
  const jdExcerpt = extractHighSignalJdContext(
    `${job.description || ''}\nMatch signals: ${job.reasons || ''}\nGap: ${job.gap || ''}\nLead Angle: ${job.resumeAngle || ''}`,
    2800
  );

  const prompt = `Build a complete grounded Apply Kit for ${profile.name} applying to ${job.title} at ${job.company} (${job.location || 'India / Remote'}).

CRITICAL RULES:
- Cite ONLY metrics, experience, and skills present under VERIFIED CANDIDATE PROOF. Zero fabricated facts.
- NEVER write placeholders such as [Hiring Manager Name], [Your Name], "Nothing", TBD, or N/A.

VERIFIED CANDIDATE PROOF:
- Name: ${profile.name}
- Experience: ${profile.experience_level} (${profile.experience_years} yrs)
- Portfolio: ${profile.portfolio}
- Verified Quantified Metrics: ${verifiedMetrics.join(' | ') || 'None — ground strictly in verified skills below'}
- Verified Skills: ${(profile.skills || []).join(', ')}

TARGET ROLE:
${jdExcerpt}

Return strictly valid JSON:
{
  "tailored_summary": "2-sentence ATS summary mirroring JD language",
  "tailored_bullets": [
    { "bullet": "STAR bullet", "grounded_proof": "Verified metric or skill", "jd_alignment": "JD requirement" }
  ],
  "ats_keywords_matched": ["up to 8 exact JD keywords candidate has"],
  "ats_keywords_to_prep": ["up to 5 JD keywords not in profile"],
  "cover_note_subject": "Concise subject",
  "cover_note_body": "150-word crisp hiring manager note with portfolio link",
  "screening_questions": [
    { "question": "Likely screening question", "answer_framework": "Concrete grounded STAR points" }
  ],
  "followup_day5": "2-sentence Day-5 nudge",
  "followup_day10": "2-sentence Day-10 value-add bump"
}`;

  const llmRes = await generateStructuredJSONWithLLM<Record<string, unknown>>(
    prompt,
    'You are an executive ATS resume and interview strategist. Ground every claim strictly in verified proof and return strictly valid JSON.',
    { thinkingLevel: 'LOW', totalBudgetMs: 7500, maxTokens: 1600 }
  );

  const fallbackBullets = (baselineTailor.tailored_bullets || []).map((b) => ({
    bullet: b.bullet,
    grounded_metric: b.grounded_proof,
    jd_keyword: b.jd_alignment,
  }));

  if (!llmRes?.data) {
    return {
      tailored_summary: baselineTailor.tailored_summary,
      tailored_bullets: fallbackBullets,
      ats_keywords_matched: baselineTailor.ats_keywords_matched,
      ats_keywords_to_prep: baselineTailor.ats_keywords_to_prep,
      cover_note_subject: baselineTailor.cover_note_subject,
      cover_note_body: baselineTailor.cover_note_body,
      screening_questions: baselinePrep.screening_questions,
      followup_day5: baselinePrep.follow_up_sequence.day_3_nudge || baselineTailor.followup_bump_1,
      followup_day10: baselinePrep.follow_up_sequence.day_7_value_add || baselineTailor.followup_bump_2,
      engine_used: baselineTailor.engine_used,
    };
  }

  const d = llmRes.data;
  const defaultProofFallback =
    verifiedMetrics[0] ||
    (profile.skills?.length ? `Verified stack: ${profile.skills.slice(0, 3).join(', ')}` : '');

  const parsedBullets = Array.isArray(d.tailored_bullets)
    ? d.tailored_bullets
        .map((item) => {
          if (typeof item === 'string' && item.trim()) {
            return {
              bullet: stripTemplatePlaceholders(item.trim(), profile.name),
              grounded_metric: defaultProofFallback,
              jd_keyword: job.title,
            };
          }
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            if (typeof obj.bullet === 'string' && obj.bullet.trim()) {
              return {
                bullet: stripTemplatePlaceholders(obj.bullet.trim(), profile.name),
                grounded_metric:
                  stripTemplatePlaceholders(String(obj.grounded_proof || obj.grounded_metric || ''), profile.name) ||
                  defaultProofFallback,
                jd_keyword: String(obj.jd_alignment || obj.jd_keyword || job.title).trim(),
              };
            }
          }
          return null;
        })
        .filter((x): x is { bullet: string; grounded_metric: string; jd_keyword: string } => Boolean(x))
        .slice(0, 4)
    : [];

  const parsedScreening = Array.isArray(d.screening_questions)
    ? d.screening_questions
        .map((q) => {
          if (q && typeof q === 'object') {
            const obj = q as Record<string, unknown>;
            const question = stripTemplatePlaceholders(String(obj.question || ''), profile.name);
            const answer_framework = stripTemplatePlaceholders(
              String(obj.answer_framework || obj.star_outline || ''),
              profile.name
            );
            if (question && answer_framework) return { question, answer_framework };
          }
          return null;
        })
        .filter((x): x is { question: string; answer_framework: string } => Boolean(x))
        .slice(0, 4)
    : [];

  return {
    tailored_summary:
      typeof d.tailored_summary === 'string' && d.tailored_summary.trim().length > 20
        ? stripTemplatePlaceholders(d.tailored_summary.trim(), profile.name)
        : baselineTailor.tailored_summary,
    tailored_bullets: parsedBullets.length > 0 ? parsedBullets : fallbackBullets,
    ats_keywords_matched:
      Array.isArray(d.ats_keywords_matched) && d.ats_keywords_matched.length > 0
        ? d.ats_keywords_matched.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
        : baselineTailor.ats_keywords_matched,
    ats_keywords_to_prep:
      Array.isArray(d.ats_keywords_to_prep) && d.ats_keywords_to_prep.length > 0
        ? d.ats_keywords_to_prep.map((k) => String(k).trim()).filter(Boolean).slice(0, 5)
        : baselineTailor.ats_keywords_to_prep,
    cover_note_subject:
      typeof d.cover_note_subject === 'string' && d.cover_note_subject.trim()
        ? stripTemplatePlaceholders(d.cover_note_subject.trim(), profile.name)
        : baselineTailor.cover_note_subject,
    cover_note_body:
      typeof d.cover_note_body === 'string' && d.cover_note_body.trim().length > 40
        ? stripTemplatePlaceholders(d.cover_note_body.trim(), profile.name)
        : baselineTailor.cover_note_body,
    screening_questions:
      parsedScreening.length > 0 ? parsedScreening : baselinePrep.screening_questions,
    followup_day5:
      typeof d.followup_day5 === 'string' && d.followup_day5.trim().length > 20
        ? stripTemplatePlaceholders(d.followup_day5.trim(), profile.name)
        : baselinePrep.follow_up_sequence.day_3_nudge || baselineTailor.followup_bump_1,
    followup_day10:
      typeof d.followup_day10 === 'string' && d.followup_day10.trim().length > 20
        ? stripTemplatePlaceholders(d.followup_day10.trim(), profile.name)
        : baselinePrep.follow_up_sequence.day_7_value_add || baselineTailor.followup_bump_2,
    engine_used: llmRes.engine_used,
  };
}

export function formatTailorPackAsMarkdown(
  pack: TailorPackResult,
  job: { title: string; company: string; location?: string; url?: string }
): string {
  const lines = [
    `# ATS Tailor Brief — ${job.title} @ ${job.company}`,
    job.location ? `**Location:** ${job.location}` : '',
    job.url ? `**Apply URL:** ${job.url}` : '',
    `**Engine:** ${pack.engine_used}`,
    '',
    '## Tailored Summary',
    pack.tailored_summary,
    '',
    '## Grounded STAR Resume Bullets',
    ...pack.tailored_bullets.map(
      (b, idx) =>
        `${idx + 1}. ${b.bullet}\n   - *Grounded Proof:* ${b.grounded_proof}\n   - *JD Alignment:* ${b.jd_alignment}`
    ),
    '',
    `## ATS Keywords Matched`,
    pack.ats_keywords_matched.join(' · '),
    '',
    ...(pack.ats_keywords_to_prep.length > 0
      ? [`## Keywords to Address Honestly in Interview`, pack.ats_keywords_to_prep.join(' · '), '']
      : []),
    '## Cover Note',
    `**Subject:** ${pack.cover_note_subject}`,
    '',
    pack.cover_note_body,
    '',
    '## Follow-Up Cadence',
    `- **Day 5 Bump #1:** ${pack.followup_bump_1}`,
    `- **Day 11 Bump #2:** ${pack.followup_bump_2}`,
  ];
  return lines.filter((l) => l !== undefined).join('\n');
}
