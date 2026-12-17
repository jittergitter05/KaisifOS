export interface EligibilityJobInput {
  title?: string;
  company?: string | { display_name?: string };
  location?: string;
  description?: string;
  descriptionSnippet?: string;
  salary?: string;
  postedAt?: string | number | null;
  datePosted?: string | number | null;
  validThrough?: string | number | null;
  date?: string | null;
  discoveredDate?: string | null;
}

export type CandidateGeoScope =
  | 'target_cities_only'
  | 'target_cities_and_india_remote'
  | 'relocate_india'
  | 'global_remote';

export interface EligibilityProfileInput {
  target_roles?: string[];
  target_cities?: string[];
  open_to_relocation?: boolean;
  geo_scope?: CandidateGeoScope;
  relocation_preference?: {
    willing?: boolean;
    preferred_regions?: string[];
  };
  experience_years?: number;
  experience_level?: string;
  max_job_age_days?: number;
}

export interface ListingFreshnessResult {
  status: 'fresh' | 'aging' | 'stale' | 'expired' | 'unknown';
  label: string;
  postedDate: string | null;
  validThrough: string | null;
  ageDays: number | null;
  discoveryAgeDays: number | null;
  postedSource: 'ats_field' | 'jd_text' | 'relative_text' | 'none';
  expiredCohortYear: number | null;
  isExpired: boolean;
  isStale: boolean;
  isStaleOrExpired: boolean;
  isDiscoveryAged: boolean;
  hardBlocked: boolean;
  staleReason: string;
}

export interface HardEligibilityResult {
  eligible: boolean;
  reasons: string[];
  flags: {
    workAuthBlocked: boolean;
    geoBlocked: boolean;
    seniorityBlocked: boolean;
    staleOrExpiredBlocked: boolean;
    matchesTargetHub: boolean;
    isIndiaAccessibleRemote: boolean;
    hasStrictFresherBlocker: boolean;
    requiredYears: number | null;
    descriptionLength: number;
    hasThinDescription: boolean;
    freshness: ListingFreshnessResult;
  };
}

export function decodeAndStripHtml(input: string): string;
export function normalizeApplyUrl(rawUrl: string | undefined | null): string;
export function extractRequiredYearsStrict(fullText: string): number | null;
export function buildCanonicalJobKey(
  company: string | { display_name?: string } | undefined | null,
  title: string | undefined | null,
  location?: string | null
): string;
export function getSourceUrlPriority(sourceOrUrl: string | undefined | null): number;
export function normalizePostingDate(
  rawValue: string | number | null | undefined,
  nowInput?: Date | string | number
): { isoDate: string; ageDays: number; isApproximatePlus: boolean } | null;
export function evaluateListingFreshness(
  job?: EligibilityJobInput,
  options?: { now?: Date; maxAgeDays?: number; includeDiscoveryAge?: boolean }
): ListingFreshnessResult;
export function evaluateHardEligibility(
  job: EligibilityJobInput,
  profile: EligibilityProfileInput,
  options?: { now?: Date; maxAgeDays?: number }
): HardEligibilityResult;

