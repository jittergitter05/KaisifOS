export interface StatTrackableJob {
  status?: string | null;
  score?: number | null;
  evaluationStatus?: string | null;
  needsLlmRetry?: boolean | null;
  appliedAt?: string | null;
  lastFollowUpAt?: string | null;
  followUpCount?: number | null;
  date?: string | null;
}

export interface UnifiedPipelineStats {
  /** Total raw records passed in */
  totalRows: number;
  /** Non-rejected / non-ghosted active records across NEW + active pipeline stages */
  activeNonRejected: number;
  /** Active pipeline stages excluding NEW, REJECTED, GHOSTED, ARCHIVED, WITHDRAWN */
  activePipeline: number;
  newCount: number;
  shortlistedCount: number;
  outreachDraftedCount: number;
  appliedCount: number;
  repliedCount: number;
  interviewCount: number;
  offerCount: number;
  rejectedCount: number;
  ghostedCount: number;
  pendingRetryCount: number;
  /** Strictly rows in APPLIED or OUTREACH_DRAFTED stage that qualify for Follow-Up outreach (excl. REJECTED/INTERVIEW/OFFER) */
  followUpPoolCount: number;
  /** Strictly APPLIED / OUTREACH_DRAFTED rows missing applied_at & last_followup_at */
  missingAppliedDateCount: number;
  /** Combined downstream engagement count (APPLIED + REPLIED + INTERVIEW + OFFER) */
  engagedCount: number;
}

/**
 * Single authoritative pipeline statistics helper used across Overview/Tracker headers,
 * Follow-Up queues, Resume Studio coverage counters, and health telemetry.
 * Never conflates REJECTED / GHOSTED / ARCHIVED rows inside Applied or Active totals.
 */
export function computePipelineStats(jobs: StatTrackableJob[]): UnifiedPipelineStats {
  const list = Array.isArray(jobs) ? jobs : [];

  let newCount = 0;
  let shortlistedCount = 0;
  let outreachDraftedCount = 0;
  let appliedCount = 0;
  let repliedCount = 0;
  let interviewCount = 0;
  let offerCount = 0;
  let rejectedCount = 0;
  let ghostedCount = 0;
  let pendingRetryCount = 0;
  let missingAppliedDateCount = 0;

  for (const job of list) {
    const stage = String(job.status || 'NEW').trim().toUpperCase();
    if (job.needsLlmRetry) {
      pendingRetryCount += 1;
    }

    switch (stage) {
      case 'NEW':
        newCount += 1;
        break;
      case 'SHORTLISTED':
        shortlistedCount += 1;
        break;
      case 'OUTREACH_DRAFTED':
        outreachDraftedCount += 1;
        if (!job.appliedAt && !job.lastFollowUpAt) missingAppliedDateCount += 1;
        break;
      case 'APPLIED':
        appliedCount += 1;
        if (!job.appliedAt && !job.lastFollowUpAt) missingAppliedDateCount += 1;
        break;
      case 'REPLIED':
        repliedCount += 1;
        break;
      case 'INTERVIEW':
        interviewCount += 1;
        break;
      case 'OFFER':
        offerCount += 1;
        break;
      case 'GHOSTED':
        ghostedCount += 1;
        break;
      case 'REJECTED':
      case 'IGNORED':
      case 'WITHDRAWN':
      case 'ARCHIVED':
        rejectedCount += 1;
        break;
      default:
        newCount += 1;
        break;
    }
  }

  const activePipeline =
    shortlistedCount +
    outreachDraftedCount +
    appliedCount +
    repliedCount +
    interviewCount +
    offerCount;

  const activeNonRejected = newCount + activePipeline;
  const followUpPoolCount = appliedCount + outreachDraftedCount;
  const engagedCount = appliedCount + repliedCount + interviewCount + offerCount;

  return {
    totalRows: list.length,
    activeNonRejected,
    activePipeline,
    newCount,
    shortlistedCount,
    outreachDraftedCount,
    appliedCount,
    repliedCount,
    interviewCount,
    offerCount,
    rejectedCount,
    ghostedCount,
    pendingRetryCount,
    followUpPoolCount,
    missingAppliedDateCount,
    engagedCount,
  };
}
