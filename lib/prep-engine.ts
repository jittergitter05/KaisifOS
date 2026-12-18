import { CandidateProfile, getCandidateProfileAsync, sanitizeProofMetrics } from './profile';
import { generateStructuredJSONWithLLM } from './llm';
import { extractHighSignalJdContext, stripTemplatePlaceholders, trimTrailingPeriod } from './utils';

export interface RolePrepPack {
  company: string;
  title: string;
  engine_used: string;
  tailored_bullets: string[];
  screening_questions: Array<{
    question: string;
    answer_framework: string;
  }>;
  follow_up_sequence: {
    day_3_nudge: string;
    day_7_value_add: string;
  };
  defendable_proof_anchors?: string[];
}

export function buildDeterministicRolePrepPack(
  job: {
    title: string;
    company: string;
    reasons?: string;
    gap?: string;
    description?: string;
  },
  profile: CandidateProfile
): RolePrepPack {
  const safeMetrics = sanitizeProofMetrics(profile.key_metrics);
  const m1 = safeMetrics[0] ? trimTrailingPeriod(safeMetrics[0]) : '';
  const m2 = safeMetrics[1] ? trimTrailingPeriod(safeMetrics[1]) : '';
  const m3 = safeMetrics[2] ? trimTrailingPeriod(safeMetrics[2]) : '';
  const skillsList = (profile.skills || []).slice(0, 5).join(', ') || 'product strategy and analytics';
  const cleanPortfolio = trimTrailingPeriod(profile.portfolio || '');

  const bullets: string[] = [];
  if (m1) {
    bullets.push(`Spearheaded high-velocity execution (${m1}), directly transferable to ${job.company}'s ${job.title} roadmap.`);
  }
  if (m2) {
    bullets.push(`Scaled measurable funnel conversion and discovery (${m2}) by combining ${skillsList} with rapid experimentation.`);
  }
  if (m3) {
    bullets.push(`${m3}, reducing manual operational overhead and accelerating 0-to-1 launch cadence.`);
  }
  if (bullets.length < 3) {
    bullets.push(
      `Applied ${skillsList} to structure user discovery, product specs, and experimentation loops tailored to ${job.company}'s ${job.title} scope.`
    );
  }
  if (bullets.length < 4) {
    bullets.push(
      `Synthesized qualitative user signals and quantitative telemetry into repeatable cross-functional playbooks.`
    );
  }

  return {
    company: job.company,
    title: job.title,
    engine_used: 'Deterministic STAR Copilot v3.0',
    defendable_proof_anchors: safeMetrics.slice(0, 3),
    tailored_bullets: bullets.slice(0, 4),
    screening_questions: [
      {
        question: `Why ${job.company} and why the ${job.title} role right now?`,
        answer_framework: m1
          ? `Anchor on ${job.company}'s product velocity and connect immediately to your verified proof: "${m1}"${m2 ? ` and "${m2}"` : ''}. Explain how you operate with ${skillsList}.`
          : `Anchor on ${job.company}'s product roadmap and explain how your hands-on experience in ${skillsList} maps directly to the ${job.title} priorities.`,
      },
      {
        question: `How do you address potential experience or skill gaps for the ${job.title} role?`,
        answer_framework: m2 || m1
          ? `Reframe tenure into output density: walk through the workflow behind "${m2 || m1}"${job.gap && !/^highlight\b/i.test(job.gap) ? ` (addressing: ${trimTrailingPeriod(job.gap)})` : ''} and offer a concrete 30-day execution plan for ${job.company}.`
          : `Reframe tenure into shipping velocity using your core stack (${skillsList})${job.gap && !/^highlight\b/i.test(job.gap) ? ` — address ${trimTrailingPeriod(job.gap)}` : ''} — and present a concise 30-day onboarding plan for ${job.company}.`,
      },
      {
        question: `Walk through a high-impact experiment or system you shipped end-to-end.`,
        answer_framework: `Use the STAR method: Situation (baseline bottleneck), Task (objective), Action (leveraging ${skillsList}), Result (${m1 || 'measurable outcome observed directly in your work'}).`,
      },
    ],
    follow_up_sequence: {
      day_3_nudge: stripTemplatePlaceholders(
        `Hi ${job.company} team — following up on my application for ${job.title}. ${
          m1 ? `Having delivered ${m1}${m2 ? ` and ${m2}` : ''} in my recent work, I'd` : `With hands-on experience in ${skillsList}, I'd`
        } love to share a concise 3-point execution brief for my first 30 days at ${job.company}.`,
        profile.name
      ),
      day_7_value_add: stripTemplatePlaceholders(
        `Hi ${job.company} team — circling back one last time on the ${job.title} role. I put together a quick teardown of ${job.company}'s workflow based on ${
          m2 || m1 ? `the systems that helped me achieve ${m2 || m1}` : `workflows across ${skillsList}`
        }${cleanPortfolio ? `. Happy to share (${cleanPortfolio})` : '. Happy to share if helpful'}.`,
        profile.name
      ),
    },
  };
}

export async function generateRolePrepPack(
  job: {
    title: string;
    company: string;
    reasons?: string;
    gap?: string;
    description?: string;
  },
  profileOverride?: CandidateProfile
): Promise<RolePrepPack> {
  const profile = profileOverride || (await getCandidateProfileAsync());
  const deterministicPack = buildDeterministicRolePrepPack(job, profile);
  const jdExcerpt = job.description ? extractHighSignalJdContext(job.description, 1500) : '';

  const prompt = `Generate an executive Role Prep Pack for ${profile.name} applying to "${job.title}" at "${job.company}".
Return ONLY valid JSON matching the exact schema below.

CRITICAL GROUNDING RULE:
- Use ONLY the verified metrics, skills, and portfolio listed under CANDIDATE. NEVER fabricate numbers, employers, or years of experience.

CANDIDATE:
- Name: ${profile.name}
- Experience: ${profile.experience_level}
- Verified Proof Metrics: ${sanitizeProofMetrics(profile.key_metrics).join(' | ') || 'None — ground strictly in verified skills below'}
- Skills: ${profile.skills.join(', ')}
- Portfolio: ${profile.portfolio}
- PLACEHOLDER BAN: NEVER write [Hiring Manager Name], [Your Name], "Nothing", TBD, or N/A.

TARGET ROLE:
- Title: ${job.title}
- Company: ${job.company}
- Fit Reasons: ${job.reasons || 'Strong role alignment'}
- Identified Gap to Mitigate: ${job.gap || 'Emphasize hands-on shipping velocity'}${jdExcerpt ? `\n- Key JD Context:\n${jdExcerpt}` : ''}

Return JSON with exact keys:
{
  "tailored_bullets": [
    "4 STAR-format resume bullets rewriting the candidate's real metrics specifically for this role"
  ],
  "screening_questions": [
    {
      "question": "Likely recruiter/hiring manager question 1",
      "answer_framework": "Concrete talking points using candidate metrics"
    },
    {
      "question": "Question 2 addressing the role gap",
      "answer_framework": "Concrete mitigation strategy"
    },
    {
      "question": "Question 3 on technical/functional execution",
      "answer_framework": "Concrete talking points"
    }
  ],
  "follow_up_sequence": {
    "day_3_nudge": "Concise Day-3 follow-up message",
    "day_7_value_add": "Value-add Day-7 follow-up message"
  }
}`;

  const llmRes = await generateStructuredJSONWithLLM<Partial<RolePrepPack>>(
    prompt,
    'You are an executive interview and resume strategist. Cite only verified metrics and output strictly valid JSON.',
    { thinkingLevel: 'LOW' }
  );

  if (
    llmRes &&
    Array.isArray(llmRes.data.tailored_bullets) &&
    llmRes.data.tailored_bullets.length > 0
  ) {
    return {
      company: job.company,
      title: job.title,
      engine_used: llmRes.engine_used,
      defendable_proof_anchors: deterministicPack.defendable_proof_anchors,
      tailored_bullets: llmRes.data.tailored_bullets,
      screening_questions:
        Array.isArray(llmRes.data.screening_questions) &&
        llmRes.data.screening_questions.length > 0
          ? llmRes.data.screening_questions
          : deterministicPack.screening_questions,
      follow_up_sequence:
        llmRes.data.follow_up_sequence?.day_3_nudge
          ? {
              day_3_nudge: llmRes.data.follow_up_sequence.day_3_nudge,
              day_7_value_add:
                llmRes.data.follow_up_sequence.day_7_value_add ||
                deterministicPack.follow_up_sequence.day_7_value_add,
            }
          : deterministicPack.follow_up_sequence,
    };
  }

  return deterministicPack;
}
