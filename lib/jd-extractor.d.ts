export interface JdClauses {
  jdReadStatus: 'full_jd' | 'partial_jd' | 'listing_only';
  jdCharCount: number;
  verifiedLocation: string;
  workMode: 'Remote' | 'Hybrid' | 'On-site' | 'Unspecified';
  locationEvidence: string;
  locationMismatch: boolean;
  jdDetectedHub: string | null;
  jdRequiresPhysicalOffice: boolean;
  verifiedSalary: string;
  salaryEvidence: string;
  meetsSalaryFloor: 'yes' | 'no' | 'unknown';
  requiredExperience: string;
  experienceYearsMin: number | null;
  experienceEvidence: string;
  workAuthClause: string;
  workAuthEvidence: string;
  expectedSkills: string[];
  mustHaveSkills: string[];
  niceToHaveSkills: string[];
  matchedCandidateSkills: string[];
  missingExpectedSkills: string[];
  postedDate?: string | null;
  validThrough?: string | null;
  freshnessStatus?: 'fresh' | 'aging' | 'stale' | 'expired' | 'unknown';
  freshnessLabel?: string;
  ageDays?: number | null;
  isStaleOrExpired?: boolean;
  staleReason?: string;
}

export function extractJdClauses(
  job: {
    title?: string;
    location?: string;
    salary?: string;
    salary_min?: number | null;
    salary_max?: number | null;
    description?: string;
    postedAt?: string | number | null;
    datePosted?: string | number | null;
    validThrough?: string | number | null;
    date?: string | null;
  },
  profile?: {
    target_cities?: string[];
    min_salary_lpa?: number;
    min_salary_usd_annual?: number;
    skills?: string[];
    max_job_age_days?: number;
  }
): JdClauses;

export function mergeJdClausesWithLlm(
  baseClauses: JdClauses,
  llmData: Record<string, unknown> | null | undefined,
  profile?: {
    target_cities?: string[];
    min_salary_lpa?: number;
    min_salary_usd_annual?: number;
    skills?: string[];
  }
): JdClauses;

export function formatJdClausesBrief(clauses: JdClauses | null | undefined): string;
