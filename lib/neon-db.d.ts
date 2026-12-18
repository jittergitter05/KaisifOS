import type { CandidateProfile } from './profile-presets';
import type { JdClauses } from './jd-extractor';

export interface NeonSourceRef {
  source: string;
  url: string;
  id?: string;
  seenAt?: string;
}

export interface NeonCanonicalState {
  canonicalKey: string;
  id: string;
  score: number;
  status: string;
  evaluationStatus: string;
  needsLlmRetry: boolean;
  url: string;
  sourcesSeen: NeonSourceRef[];
}

export interface NeonPipelineJob {
  canonicalKey: string;
  id: string;
  date: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  description?: string;
  descriptionSnippet?: string;
  score: number;
  reasons: string;
  gap: string;
  url: string;
  source?: string;
  dm: string;
  emailDraft: string;
  resumeAngle: string;
  status: string;
  evaluationStatus: string;
  needsLlmRetry: boolean;
  sourcesSeen: NeonSourceRef[];
  subscores?: Record<string, unknown>;
  jdClauses?: JdClauses;
  applyKit?: Record<string, unknown>;
  metricsVersion?: string;
  appliedAt?: string | null;
  lastFollowUpAt?: string | null;
  followUpCount?: number;
  lastReplySummary?: string;
  lastReplyClassification?: string;
}

export interface NeonJobUpsertInput {
  id?: string;
  canonicalKey?: string;
  date?: string;
  title?: string;
  company?: string;
  location?: string;
  salary?: string;
  description?: string;
  descriptionSnippet?: string;
  url?: string;
  source?: string;
  sourcesSeen?: NeonSourceRef[];
  score?: number;
  evaluationStatus?: string;
  needsLlmRetry?: boolean;
  status?: string;
  pipelineStage?: string;
  reasons?: string;
  hardRejectReason?: string;
  gap?: string;
  dm?: string;
  dmDraft?: string;
  emailDraft?: string;
  resumeAngle?: string;
  subscores?: Record<string, unknown>;
  jdClauses?: JdClauses;
  applyKit?: Record<string, unknown>;
  metricsVersion?: string;
}

export interface NeonScoutRunTelemetry {
  mode?: string;
  runner?: string;
  totalFetched?: number;
  rawFetched?: number;
  canonicalDedupSaved?: number;
  hardGateRejected?: number;
  evaluatedCount?: number;
  committedCount?: number;
  queuedForRetry?: number;
  queuedForRetryCount?: number;
  durationMs?: number;
  sourceCounts?: Record<string, number>;
  hardGateReasons?: Record<string, number>;
  rejectionBreakdown?: Record<string, number>;
}

export interface NeonTelemetrySummary {
  activeJobs: number;
  rejectedGateJobs: number;
  pendingRetryJobs: number;
  multiSourceMergedJobs: number;
  lastRun: Record<string, unknown> | null;
}

export function sanitizePostgresErrorMessage(err: unknown): string;
export function isNeonPostgresConfigured(): boolean;
export function computeProfileVersionHash(profile: Partial<CandidateProfile>): string;
export function computeMetricsVersionHash(keyMetrics: string[] | undefined): string;
export function ensureNeonSchema(): Promise<boolean>;
export function getNeonCanonicalStateMap(): Promise<Map<string, NeonCanonicalState>>;
export function getNeonJobsPendingLlmRetry(limit?: number): Promise<NeonPipelineJob[]>;
export function getNeonAppliedJobs(limit?: number): Promise<Array<{
  canonicalKey: string;
  id: string;
  title: string;
  company: string;
  status: string;
}>>;
export function upsertNeonCanonicalJob(
  record: NeonJobUpsertInput
): Promise<{ ok: boolean; merged: boolean; error?: string }>;
export function getNeonPipelineJobs(options?: {
  includeRetryPending?: boolean;
}): Promise<NeonPipelineJob[] | null>;
export function updateNeonJobFields(
  target: { id?: string; canonicalKey?: string },
  patch: {
    status?: string;
    dm?: string;
    emailDraft?: string;
    resumeAngle?: string;
    gap?: string;
    score?: number;
    reasons?: string;
    evaluationStatus?: string;
    needsLlmRetry?: boolean;
    markFollowUpSent?: boolean;
    lastReplySummary?: string;
    lastReplyClassification?: string;
    location?: string;
    salary?: string;
    descriptionSnippet?: string;
    jdClauses?: JdClauses;
    subscores?: Record<string, unknown>;
    appliedAt?: string | null;
    applyKit?: Record<string, unknown> | null;
    metricsVersion?: string;
  }
): Promise<boolean>;
export function batchUpdateNeonJobStage(
  targets: Array<{ id?: string; canonicalKey?: string }>,
  status: string
): Promise<number>;
export function readNeonCandidateProfile(): Promise<Partial<CandidateProfile> | null>;
export function writeNeonCandidateProfile(profile: CandidateProfile): Promise<boolean>;
export function recordNeonScoutRun(telemetry: NeonScoutRunTelemetry): Promise<boolean>;
export function getNeonTelemetrySummary(): Promise<NeonTelemetrySummary | null>;

export interface NeonCareerSource {
  id: string;
  company_name: string;
  career_url: string;
  adapter_type: string;
  adapter_config: Record<string, unknown>;
  category_tag: string;
  enabled: boolean;
  last_checked_at: string | null;
  last_status: string;
  last_job_count: number;
  last_error: string;
}

export function listNeonCareerSources(): Promise<NeonCareerSource[] | null>;
export function upsertNeonCareerSource(source: Partial<NeonCareerSource> & { id: string; company_name: string; career_url: string }): Promise<boolean>;
export function updateNeonCareerSourceHealth(
  id: string,
  health: {
    status: string;
    jobCount: number;
    error?: string;
    adapterType?: string;
    adapterConfig?: Record<string, unknown>;
  }
): Promise<boolean>;
export function deleteNeonCareerSource(id: string): Promise<boolean>;

export interface NeonResumeVersion {
  id: string;
  label: string;
  sourceChannel: string;
  rawText: string;
  parsed: Record<string, unknown>;
  audit: Record<string, unknown>;
  overallScore: number;
  createdAt: string;
  updatedAt: string;
}

export function listNeonResumes(limit?: number): Promise<NeonResumeVersion[] | null>;
export function upsertNeonResume(record: Partial<NeonResumeVersion> & { id: string; label: string; rawText: string }): Promise<boolean>;
export function deleteNeonResume(id: string): Promise<boolean>;

export interface NeonResumeFileMeta {
  exists: boolean;
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  updatedAt?: string | null;
}

export interface NeonResumeFileRecord {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
  updatedAt?: string | null;
}

export function saveNeonResumeFile(input: {
  filename: string;
  mimeType?: string;
  sizeBytes: number;
  dataBase64: string;
}): Promise<boolean>;
export function getNeonResumeFileMeta(): Promise<NeonResumeFileMeta | null>;
export function getNeonResumeFile(): Promise<NeonResumeFileRecord | null>;
export function deleteNeonResumeFile(): Promise<boolean>;

export function checkNeonRateLimit(
  bucket: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number } | null>;

export function archiveMissingOfficialBoardJobs(
  companyPrefixes: string[],
  activeNormalizedUrls: Set<string>
): Promise<number>;

export interface NeonWorkspaceCleanupResult {
  ok: boolean;
  dedupMerged: number;
  archivedIneligible: number;
  scrubbedDrafts: number;
  migratedSources: number;
  cleanedProfileMetrics: boolean;
  error?: string;
}

export function cleanupNeonWorkspaceData(
  profile: Partial<CandidateProfile> | null,
  options?: { archiveIneligibleNew?: boolean }
): Promise<NeonWorkspaceCleanupResult>;


