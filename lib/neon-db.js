import pg from 'pg';
import { evaluateHardEligibility, normalizeApplyUrl } from './eligibility.js';

const { Pool } = pg;

let poolInstance = null;

export function sanitizePostgresErrorMessage(err) {
  const raw = String(err?.message || err || 'Unknown database error');
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgresql://[REDACTED]')
    .replace(/(password|pwd|token|secret)=([^\s&"']+)/gi, '$1=[REDACTED]')
    .slice(0, 300);
}

function getRawNeonConnectionString() {
  const pooled = String(process.env.DATABASE_URL_POOLED || '').trim();
  if (/^postgres(?:ql)?:\/\//i.test(pooled)) return pooled;
  const direct = String(process.env.DATABASE_URL || '').trim();
  if (/^postgres(?:ql)?:\/\//i.test(direct)) return direct;
  return '';
}

function normalizeNeonConnectionString(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const isLocal =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1';
    if (!isLocal && parsed.searchParams.get('sslmode') === 'require') {
      // Upgrade libpq alias 'require' to strict 'verify-full' so TLS validates cert & hostname without pg deprecation warning
      parsed.searchParams.set('sslmode', 'verify-full');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function isNeonPostgresConfigured() {
  return Boolean(getRawNeonConnectionString());
}

function getPool() {
  const raw = getRawNeonConnectionString();
  if (!raw) return null;
  const g = globalThis;
  if (g.__kaisifNeonPool && g.__kaisifNeonPoolKey === raw) {
    return g.__kaisifNeonPool;
  }
  if (!poolInstance || g.__kaisifNeonPoolKey !== raw) {
    const connectionString = normalizeNeonConnectionString(raw);
    const isLocal =
      connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
    poolInstance = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 8000,
      ssl: isLocal ? false : { rejectUnauthorized: true },
    });
    poolInstance.on('error', (err) => {
      console.warn('[NeonDB] Idle pool warning:', sanitizePostgresErrorMessage(err));
    });
    g.__kaisifNeonPool = poolInstance;
    g.__kaisifNeonPoolKey = raw;
  }
  return poolInstance;
}

export function computeProfileVersionHash(profile) {
  const payload = JSON.stringify({
    target_roles: profile?.target_roles || [],
    target_cities: profile?.target_cities || [],
    open_to_relocation: Boolean(profile?.open_to_relocation),
    geo_scope: profile?.geo_scope || '',
    experience_years: Number(profile?.experience_years || 0),
    skills: profile?.skills || [],
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `v_${(hash >>> 0).toString(16)}`;
}

export function computeMetricsVersionHash(keyMetrics) {
  const payload = JSON.stringify(Array.isArray(keyMetrics) ? keyMetrics : []);
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `m_${(hash >>> 0).toString(16)}`;
}

let schemaInitialized = false;
let schemaInitPromise = null;

export async function ensureNeonSchema() {
  const pool = getPool();
  if (!pool) return false;
  if (schemaInitialized) return true;
  if (schemaInitPromise) return schemaInitPromise;

  schemaInitPromise = (async () => {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS kaisifos_jobs (
          canonical_key TEXT PRIMARY KEY,
          primary_id TEXT NOT NULL,
          discovered_date TEXT NOT NULL,
          title TEXT NOT NULL,
          company TEXT NOT NULL,
          location TEXT DEFAULT '',
          salary TEXT DEFAULT '',
          description_snippet TEXT DEFAULT '',
          score INTEGER DEFAULT 0,
          reasons TEXT DEFAULT '',
          gap TEXT DEFAULT '',
          apply_url TEXT DEFAULT '',
          dm_draft TEXT DEFAULT '',
          email_draft TEXT DEFAULT '',
          resume_angle TEXT DEFAULT '',
          stage TEXT DEFAULT 'NEW',
          evaluation_status TEXT DEFAULT 'LLM_SCORED',
          needs_llm_retry BOOLEAN DEFAULT FALSE,
          sources_seen JSONB DEFAULT '[]'::jsonb,
          subscores JSONB DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS description_snippet TEXT DEFAULT '';
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS applied_at TIMESTAMPTZ;
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS last_followup_at TIMESTAMPTZ;
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS followup_count INTEGER DEFAULT 0;
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS last_reply_summary TEXT DEFAULT '';
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS last_reply_classification TEXT DEFAULT '';
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS jd_clauses JSONB DEFAULT '{}'::jsonb;
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS apply_kit_json JSONB DEFAULT '{}'::jsonb;
        ALTER TABLE kaisifos_jobs ADD COLUMN IF NOT EXISTS metrics_version TEXT DEFAULT '';

        CREATE INDEX IF NOT EXISTS idx_kaisifos_jobs_primary_id ON kaisifos_jobs (primary_id);
        CREATE INDEX IF NOT EXISTS idx_kaisifos_jobs_stage ON kaisifos_jobs (stage);
        CREATE INDEX IF NOT EXISTS idx_kaisifos_jobs_retry ON kaisifos_jobs (needs_llm_retry);
        CREATE INDEX IF NOT EXISTS idx_kaisifos_jobs_eval_stage_date ON kaisifos_jobs (evaluation_status, stage, discovered_date);
        CREATE INDEX IF NOT EXISTS idx_kaisifos_jobs_stage_updated ON kaisifos_jobs (stage, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_kaisifos_jobs_apply_url ON kaisifos_jobs (apply_url);

        CREATE TABLE IF NOT EXISTS kaisifos_rate_limits (
          bucket TEXT PRIMARY KEY,
          count INTEGER NOT NULL DEFAULT 0,
          reset_at TIMESTAMPTZ NOT NULL
        );

        CREATE TABLE IF NOT EXISTS kaisifos_profile (
          id INTEGER PRIMARY KEY DEFAULT 1,
          profile_json JSONB NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS kaisifos_scout_runs (
          id SERIAL PRIMARY KEY,
          run_at TIMESTAMPTZ DEFAULT NOW(),
          mode TEXT DEFAULT 'live_sweep',
          runner TEXT DEFAULT 'live_sweep',
          total_fetched INTEGER DEFAULT 0,
          canonical_dedup_saved INTEGER DEFAULT 0,
          hard_gate_rejected INTEGER DEFAULT 0,
          evaluated_count INTEGER DEFAULT 0,
          committed_count INTEGER DEFAULT 0,
          queued_for_retry INTEGER DEFAULT 0,
          duration_ms INTEGER DEFAULT 0,
          source_counts JSONB DEFAULT '{}'::jsonb,
          hard_gate_reasons JSONB DEFAULT '{}'::jsonb
        );

        ALTER TABLE kaisifos_scout_runs ADD COLUMN IF NOT EXISTS runner TEXT DEFAULT 'live_sweep';
        ALTER TABLE kaisifos_scout_runs ADD COLUMN IF NOT EXISTS duration_ms INTEGER DEFAULT 0;

        CREATE TABLE IF NOT EXISTS kaisifos_sources (
          id TEXT PRIMARY KEY,
          company_name TEXT NOT NULL,
          career_url TEXT NOT NULL,
          adapter_type TEXT DEFAULT 'auto',
          adapter_config JSONB DEFAULT '{}'::jsonb,
          category_tag TEXT DEFAULT 'Direct Careers',
          enabled BOOLEAN DEFAULT TRUE,
          last_checked_at TIMESTAMPTZ,
          last_status TEXT DEFAULT 'pending',
          last_job_count INTEGER DEFAULT 0,
          last_error TEXT DEFAULT '',
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_kaisifos_sources_enabled ON kaisifos_sources (enabled);

        CREATE TABLE IF NOT EXISTS kaisifos_resumes (
          id TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          source_channel TEXT DEFAULT 'pdf_upload',
          raw_text TEXT NOT NULL,
          parsed_json JSONB DEFAULT '{}'::jsonb,
          audit_json JSONB DEFAULT '{}'::jsonb,
          overall_score INTEGER DEFAULT 0,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_kaisifos_resumes_updated ON kaisifos_resumes (updated_at DESC);

        CREATE TABLE IF NOT EXISTS kaisifos_resume_files (
          id INTEGER PRIMARY KEY DEFAULT 1,
          filename TEXT NOT NULL,
          mime_type TEXT NOT NULL DEFAULT 'application/pdf',
          size_bytes INTEGER NOT NULL DEFAULT 0,
          data_base64 TEXT NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      schemaInitialized = true;
      return true;
    } catch (err) {
      schemaInitPromise = null;
      throw err;
    }
  })();

  return schemaInitPromise;
}

export async function getNeonCanonicalStateMap(limit = 5000) {
  const pool = getPool();
  const map = new Map();
  if (!pool) return map;
  const safeLimit = Math.max(1, Math.min(10000, Math.floor(Number(limit) || 5000)));
  try {
    await ensureNeonSchema();
    const res = await pool.query(
      `
      SELECT canonical_key, primary_id, score, stage, evaluation_status, needs_llm_retry, apply_url, sources_seen
      FROM kaisifos_jobs
      ORDER BY updated_at DESC
      LIMIT $1
      `,
      [safeLimit]
    );
    for (const row of res.rows) {
      map.set(row.canonical_key, {
        canonicalKey: row.canonical_key,
        id: row.primary_id,
        score: Number(row.score || 0),
        status: row.stage || 'NEW',
        evaluationStatus: row.evaluation_status || 'LLM_SCORED',
        needsLlmRetry: Boolean(row.needs_llm_retry),
        url: row.apply_url || '',
        sourcesSeen: Array.isArray(row.sources_seen) ? row.sources_seen : [],
      });
    }
  } catch (err) {
    console.warn('[NeonDB] getNeonCanonicalStateMap warning:', sanitizePostgresErrorMessage(err));
  }
  return map;
}

export async function getNeonJobsPendingLlmRetry(limit = 12) {
  const pool = getPool();
  if (!pool) return [];
  try {
    await ensureNeonSchema();
    const res = await pool.query(
      `
      SELECT canonical_key, primary_id, discovered_date, title, company, location, salary,
             description_snippet, score, reasons, gap, apply_url, dm_draft, email_draft,
             resume_angle, stage, sources_seen
      FROM kaisifos_jobs
      WHERE needs_llm_retry = TRUE
        AND evaluation_status NOT IN ('REJECTED_GATE', 'REJECTED_PREFILTER')
      ORDER BY score DESC, updated_at DESC
      LIMIT $1
      `,
      [limit]
    );
    return res.rows.map((r) => {
      const sources = Array.isArray(r.sources_seen) ? r.sources_seen : [];
      return {
        canonicalKey: r.canonical_key,
        id: r.primary_id,
        date: r.discovered_date,
        title: r.title,
        company: r.company,
        location: r.location || '',
        salary: r.salary || '',
        description: r.description_snippet || '',
        score: Number(r.score || 0),
        reasons: r.reasons || '',
        gap: r.gap || '',
        url: r.apply_url || '',
        source: (sources[0] && sources[0].source) || 'Retry Queue',
        dm: r.dm_draft || '',
        emailDraft: r.email_draft || '',
        resumeAngle: r.resume_angle || '',
        status: r.stage || 'NEW',
        sourcesSeen: sources,
      };
    });
  } catch (err) {
    console.warn('[NeonDB] getNeonJobsPendingLlmRetry warning:', sanitizePostgresErrorMessage(err));
    return [];
  }
}

export async function upsertNeonCanonicalJob(record) {
  const pool = getPool();
  if (!pool) return { ok: false, merged: false };
  try {
    await ensureNeonSchema();
    const canonicalKey = String(record.canonicalKey || '').trim();
    if (!canonicalKey) return { ok: false, merged: false };

    const stageValue = record.status ?? record.pipelineStage ?? 'NEW';
    const dmValue = record.dm ?? record.dmDraft ?? '';
    const descSnippet = String(record.descriptionSnippet ?? record.description ?? '').slice(0, 4000);
    const evalStatus = record.evaluationStatus || 'LLM_SCORED';
    const isRejectedGate =
      evalStatus === 'REJECTED_GATE' || evalStatus === 'REJECTED_PREFILTER';

    let existingRes = await pool.query(
      `SELECT canonical_key, primary_id, score, stage, apply_url, evaluation_status, needs_llm_retry, sources_seen
       FROM kaisifos_jobs WHERE canonical_key = $1`,
      [canonicalKey]
    );

    const normIncomingUrl = record.url ? normalizeApplyUrl(record.url) : '';
    if (existingRes.rows.length === 0 && normIncomingUrl) {
      const urlCandidates = await pool.query(
        `SELECT canonical_key, primary_id, score, stage, apply_url, evaluation_status, needs_llm_retry, sources_seen
         FROM kaisifos_jobs WHERE apply_url != '' ORDER BY updated_at DESC LIMIT 2000`
      );
      const urlMatched = urlCandidates.rows.find(
        (r) => normalizeApplyUrl(r.apply_url) === normIncomingUrl
      );
      if (urlMatched) {
        existingRes = { rows: [urlMatched] };
      }
    }

    const incomingSources = Array.isArray(record.sourcesSeen) ? record.sourcesSeen : [];
    if (existingRes.rows.length > 0) {
      const ex = existingRes.rows[0];
      const targetCanonicalKey = ex.canonical_key;
      const existingSources = Array.isArray(ex.sources_seen) ? ex.sources_seen : [];
      const seenKeySet = new Set(existingSources.map((s) => `${s.source}::${s.url}`));
      const mergedSources = [...existingSources];
      for (const s of incomingSources) {
        const k = `${s.source}::${s.url}`;
        if (!seenKeySet.has(k)) {
          seenKeySet.add(k);
          mergedSources.push(s);
        }
      }

      const shouldUpgradeEval =
        isRejectedGate ||
        (ex.needs_llm_retry && !record.needsLlmRetry) ||
        Number(record.score || 0) > Number(ex.score || 0);

      const stageRank = {
        NEW: 0,
        SHORTLISTED: 1,
        APPLIED: 2,
        REPLIED: 3,
        INTERVIEW: 4,
        OFFER: 5,
      };
      const existingRank = stageRank[String(ex.stage || 'NEW').toUpperCase()] ?? 0;
      const incomingRank = stageRank[String(stageValue || 'NEW').toUpperCase()] ?? 0;
      const resolvedStage =
        String(stageValue || '').toUpperCase() === 'REJECTED'
          ? 'REJECTED'
          : incomingRank > existingRank
            ? String(stageValue).toUpperCase()
            : String(ex.stage || 'NEW').toUpperCase();

      const incomingDate =
        typeof record.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.date.trim())
          ? record.date.trim()
          : '';

      const jdClausesJson =
        record.jdClauses && typeof record.jdClauses === 'object'
          ? JSON.stringify(record.jdClauses)
          : '';
      const subscoresJson =
        record.subscores && typeof record.subscores === 'object'
          ? JSON.stringify(record.subscores)
          : '';
      const applyKitJson =
        record.applyKit && typeof record.applyKit === 'object'
          ? JSON.stringify(record.applyKit)
          : '';
      const metricsVersionStr = String(record.metricsVersion || '').slice(0, 64);

      await pool.query(
        `
        UPDATE kaisifos_jobs
        SET score = CASE WHEN $2::boolean THEN $3 ELSE score END,
            reasons = CASE WHEN $2::boolean AND $4 != '' THEN $4 ELSE reasons END,
            gap = CASE WHEN $2::boolean AND $5 != '' THEN $5 ELSE gap END,
            apply_url = CASE WHEN $6 != '' THEN $6 ELSE apply_url END,
            dm_draft = CASE WHEN $2::boolean AND $7 != '' THEN $7 ELSE dm_draft END,
            email_draft = CASE WHEN $8 != '' THEN $8 ELSE email_draft END,
            resume_angle = CASE WHEN $2::boolean AND $9 != '' THEN $9 ELSE resume_angle END,
            evaluation_status = CASE WHEN $2::boolean THEN $10 ELSE evaluation_status END,
            needs_llm_retry = CASE WHEN $2::boolean THEN $11 ELSE needs_llm_retry END,
            sources_seen = $12::jsonb,
            stage = $13,
            description_snippet = CASE WHEN $14 != '' THEN $14 ELSE description_snippet END,
            discovered_date = CASE
              WHEN $15 != '' AND (discovered_date = '' OR $15 < discovered_date) THEN $15
              ELSE discovered_date
            END,
            location = CASE WHEN $16 != '' THEN $16 ELSE location END,
            salary = CASE WHEN $17 != '' THEN $17 ELSE salary END,
            jd_clauses = CASE WHEN $18 != '' THEN $18::jsonb ELSE jd_clauses END,
            subscores = CASE WHEN $19 != '' THEN $19::jsonb ELSE subscores END,
            apply_kit_json = CASE WHEN $20 != '' THEN $20::jsonb ELSE apply_kit_json END,
            metrics_version = CASE WHEN $2::boolean AND $21 != '' THEN $21 ELSE metrics_version END,
            updated_at = NOW()
        WHERE canonical_key = $1
        `,
        [
          targetCanonicalKey,
          shouldUpgradeEval,
          Math.round(Number(record.score ?? ex.score ?? 0)),
          record.reasons || record.hardRejectReason || '',
          record.gap || '',
          record.url || ex.apply_url || '',
          dmValue,
          record.emailDraft || '',
          record.resumeAngle || '',
          evalStatus,
          Boolean(record.needsLlmRetry),
          JSON.stringify(mergedSources),
          resolvedStage,
          descSnippet,
          incomingDate,
          record.location || '',
          record.salary || '',
          jdClausesJson,
          subscoresJson,
          applyKitJson,
          metricsVersionStr,
        ]
      );
      return { ok: true, merged: true };
    }

    await pool.query(
      `
      INSERT INTO kaisifos_jobs (
        canonical_key, primary_id, discovered_date, title, company, location, salary,
        description_snippet, score, reasons, gap, apply_url, dm_draft, email_draft,
        resume_angle, stage, evaluation_status, needs_llm_retry, sources_seen, subscores, jd_clauses,
        apply_kit_json, metrics_version, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13, $14,
        $15, $16, $17, $18, $19::jsonb, $20::jsonb, $21::jsonb,
        $22::jsonb, $23, NOW()
      )
      `,
      [
        canonicalKey,
        record.id || canonicalKey,
        record.date || new Date().toISOString().split('T')[0],
        record.title || 'Untitled Role',
        record.company || 'Unknown Company',
        record.location || '',
        record.salary || '',
        descSnippet,
        Math.round(Number(record.score || 0)),
        record.reasons || record.hardRejectReason || '',
        record.gap || '',
        record.url || '',
        dmValue,
        record.emailDraft || '',
        record.resumeAngle || '',
        stageValue,
        evalStatus,
        Boolean(record.needsLlmRetry),
        JSON.stringify(incomingSources),
        JSON.stringify(record.subscores || {}),
        JSON.stringify(record.jdClauses || {}),
        JSON.stringify(record.applyKit || {}),
        String(record.metricsVersion || '').slice(0, 64),
      ]
    );

    return { ok: true, merged: false };
  } catch (err) {
    const safeMsg = sanitizePostgresErrorMessage(err);
    console.warn('[NeonDB] upsertNeonCanonicalJob error:', safeMsg);
    return { ok: false, merged: false, error: safeMsg };
  }
}

export async function getNeonPipelineJobs(options = {}) {
  const pool = getPool();
  if (!pool) return null;
  const includeRetryPending = options?.includeRetryPending !== false;
  const safeLimit = Math.max(1, Math.min(2000, Math.floor(Number(options?.limit) || 1000)));
  try {
    await ensureNeonSchema();
    const res = await pool.query(
        `
        SELECT canonical_key, primary_id, discovered_date, title, company, location, salary,
               description_snippet, score, reasons, gap, apply_url, dm_draft, email_draft,
               resume_angle, stage, evaluation_status, needs_llm_retry, sources_seen, subscores, jd_clauses,
               apply_kit_json, metrics_version, applied_at, last_followup_at, followup_count, last_reply_summary, last_reply_classification
        FROM kaisifos_jobs
        WHERE evaluation_status NOT IN ('REJECTED_GATE', 'REJECTED_PREFILTER')
          AND ($1::boolean OR needs_llm_retry = FALSE)
        ORDER BY discovered_date DESC, score DESC, updated_at DESC
        LIMIT $2
        `,
        [includeRetryPending, safeLimit]
      );
    return res.rows.map((r) => ({
      canonicalKey: r.canonical_key,
      id: r.primary_id,
      date: r.discovered_date,
      title: r.title,
      company: r.company,
      location: r.location || '',
      salary: r.salary || '',
      descriptionSnippet: r.description_snippet || '',
      score: Number(r.score || 0),
      reasons: r.reasons || '',
      gap: r.gap || '',
      url: r.apply_url || '',
      dm: r.dm_draft || '',
      emailDraft: r.email_draft || '',
      resumeAngle: r.resume_angle || '',
      status: r.stage || 'NEW',
      evaluationStatus: r.evaluation_status || 'LLM_SCORED',
      needsLlmRetry: Boolean(r.needs_llm_retry),
      sourcesSeen: Array.isArray(r.sources_seen) ? r.sources_seen : [],
      subscores: r.subscores && typeof r.subscores === 'object' ? r.subscores : undefined,
      jdClauses:
        r.jd_clauses && typeof r.jd_clauses === 'object' && Object.keys(r.jd_clauses).length > 0
          ? r.jd_clauses
          : undefined,
      applyKit:
        r.apply_kit_json &&
        typeof r.apply_kit_json === 'object' &&
        Object.keys(r.apply_kit_json).length > 0
          ? r.apply_kit_json
          : undefined,
      metricsVersion: r.metrics_version || '',
      appliedAt: r.applied_at ? new Date(r.applied_at).toISOString() : null,
      lastFollowUpAt: r.last_followup_at ? new Date(r.last_followup_at).toISOString() : null,
      followUpCount: Number(r.followup_count || 0),
      lastReplySummary: r.last_reply_summary || '',
      lastReplyClassification: r.last_reply_classification || '',
    }));
  } catch (err) {
    console.warn('[NeonDB] getNeonPipelineJobs error:', sanitizePostgresErrorMessage(err));
    return null;
  }
}

export async function updateNeonJobFields(target, patch) {
  const pool = getPool();
  if (!pool) return false;
  try {
    await ensureNeonSchema();
    const primaryId = target?.id ? String(target.id).trim() : '';
    const canonicalKey = target?.canonicalKey ? String(target.canonicalKey).trim() : '';
    if (!primaryId && !canonicalKey) return false;

    const sets = [];
    const vals = [];
    let idx = 1;

    if (patch.status !== undefined) {
      sets.push(`stage = $${idx++}`);
      vals.push(patch.status);
      if (String(patch.status).toUpperCase() === 'APPLIED') {
        sets.push(`applied_at = COALESCE(applied_at, NOW())`);
      }
    }
    if (patch.dm !== undefined) {
      sets.push(`dm_draft = $${idx++}`);
      vals.push(patch.dm);
    }
    if (patch.emailDraft !== undefined) {
      sets.push(`email_draft = $${idx++}`);
      vals.push(patch.emailDraft);
    }
    if (patch.resumeAngle !== undefined) {
      sets.push(`resume_angle = $${idx++}`);
      vals.push(patch.resumeAngle);
    }
    if (patch.gap !== undefined) {
      sets.push(`gap = $${idx++}`);
      vals.push(patch.gap);
    }
    if (patch.score !== undefined) {
      sets.push(`score = $${idx++}`);
      vals.push(Math.round(Number(patch.score)));
    }
    if (patch.reasons !== undefined) {
      sets.push(`reasons = $${idx++}`);
      vals.push(patch.reasons);
    }
    if (patch.evaluationStatus !== undefined) {
      sets.push(`evaluation_status = $${idx++}`);
      vals.push(patch.evaluationStatus);
    }
    if (patch.needsLlmRetry !== undefined) {
      sets.push(`needs_llm_retry = $${idx++}`);
      vals.push(Boolean(patch.needsLlmRetry));
    }
    if (patch.markFollowUpSent) {
      sets.push(`last_followup_at = NOW()`);
      sets.push(`followup_count = COALESCE(followup_count, 0) + 1`);
    }
    if (patch.lastReplySummary !== undefined) {
      sets.push(`last_reply_summary = $${idx++}`);
      vals.push(String(patch.lastReplySummary || '').slice(0, 500));
    }
    if (patch.lastReplyClassification !== undefined) {
      sets.push(`last_reply_classification = $${idx++}`);
      vals.push(String(patch.lastReplyClassification || '').slice(0, 60));
    }
    if (patch.location !== undefined) {
      sets.push(`location = $${idx++}`);
      vals.push(String(patch.location || '').slice(0, 160));
    }
    if (patch.salary !== undefined) {
      sets.push(`salary = $${idx++}`);
      vals.push(String(patch.salary || '').slice(0, 120));
    }
    if (patch.descriptionSnippet !== undefined) {
      sets.push(`description_snippet = $${idx++}`);
      vals.push(String(patch.descriptionSnippet || '').slice(0, 4000));
    }
    if (patch.jdClauses !== undefined && patch.jdClauses && typeof patch.jdClauses === 'object') {
      sets.push(`jd_clauses = $${idx++}::jsonb`);
      vals.push(JSON.stringify(patch.jdClauses));
    }
    if (patch.subscores !== undefined && patch.subscores && typeof patch.subscores === 'object') {
      sets.push(`subscores = $${idx++}::jsonb`);
      vals.push(JSON.stringify(patch.subscores));
    }

    if (patch.appliedAt !== undefined) {
      if (patch.appliedAt === null || patch.appliedAt === '') {
        sets.push(`applied_at = NULL`);
      } else {
        sets.push(`applied_at = $${idx++}::timestamptz`);
        vals.push(String(patch.appliedAt));
      }
    }
    if (patch.applyKit !== undefined) {
      if (patch.applyKit === null) {
        sets.push(`apply_kit_json = '{}'::jsonb`);
      } else if (typeof patch.applyKit === 'object') {
        sets.push(`apply_kit_json = $${idx++}::jsonb`);
        vals.push(JSON.stringify(patch.applyKit));
      }
    }
    if (patch.metricsVersion !== undefined) {
      sets.push(`metrics_version = $${idx++}`);
      vals.push(String(patch.metricsVersion || '').slice(0, 64));
    }

    if (sets.length === 0) return false;
    sets.push(`updated_at = NOW()`);
    const whereClauses = [];
    if (primaryId) {
      whereClauses.push(`primary_id = $${idx++}`);
      vals.push(primaryId);
    }
    if (canonicalKey) {
      whereClauses.push(`canonical_key = $${idx++}`);
      vals.push(canonicalKey);
    }

    const res = await pool.query(
      `UPDATE kaisifos_jobs SET ${sets.join(', ')} WHERE ${whereClauses.join(' OR ')}`,
      vals
    );
    return (res.rowCount || 0) > 0;
  } catch (err) {
    console.warn('[NeonDB] updateNeonJobFields error:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function batchUpdateNeonJobStage(targets, status) {
  const pool = getPool();
  if (!pool) return 0;
  try {
    await ensureNeonSchema();
    const keys = targets
      .flatMap((t) => [t?.id, t?.canonicalKey])
      .filter(Boolean);
    if (keys.length === 0) return 0;
    const isApplied = String(status || '').toUpperCase() === 'APPLIED';
    const res = await pool.query(
      `UPDATE kaisifos_jobs
       SET stage = $1,
           applied_at = CASE WHEN $3::boolean THEN COALESCE(applied_at, NOW()) ELSE applied_at END,
           updated_at = NOW()
       WHERE primary_id = ANY($2::text[]) OR canonical_key = ANY($2::text[])`,
      [status, keys, isApplied]
    );
    return res.rowCount || 0;
  } catch (err) {
    console.warn('[NeonDB] batchUpdateNeonJobStage error:', sanitizePostgresErrorMessage(err));
    return 0;
  }
}

export async function readNeonCandidateProfile() {
  const pool = getPool();
  if (!pool) return null;
  try {
    await ensureNeonSchema();
    const res = await pool.query(`SELECT profile_json FROM kaisifos_profile WHERE id = 1`);
    if (res.rows.length > 0 && res.rows[0].profile_json) {
      return res.rows[0].profile_json;
    }
    return null;
  } catch (err) {
    console.warn('[NeonDB] readNeonCandidateProfile warning:', sanitizePostgresErrorMessage(err));
    return null;
  }
}

export async function writeNeonCandidateProfile(profile) {
  const pool = getPool();
  if (!pool) return false;
  try {
    await ensureNeonSchema();
    await pool.query(
      `
      INSERT INTO kaisifos_profile (id, profile_json, updated_at)
      VALUES (1, $1::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET profile_json = EXCLUDED.profile_json, updated_at = NOW()
      `,
      [JSON.stringify(profile)]
    );
    return true;
  } catch (err) {
    console.warn('[NeonDB] writeNeonCandidateProfile warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function recordNeonScoutRun(telemetry) {
  const pool = getPool();
  if (!pool) return false;
  try {
    await ensureNeonSchema();
    const mode = telemetry.mode || telemetry.runner || 'live_sweep';
    const runner = telemetry.runner || telemetry.mode || 'live_sweep';
    const totalFetched = Number(telemetry.totalFetched ?? telemetry.rawFetched ?? 0);
    const canonicalDedupSaved = Number(telemetry.canonicalDedupSaved ?? 0);
    const hardGateRejected = Number(telemetry.hardGateRejected ?? 0);
    const evaluatedCount = Number(telemetry.evaluatedCount ?? 0);
    const committedCount = Number(telemetry.committedCount ?? 0);
    const queuedForRetry = Number(
      telemetry.queuedForRetry ?? telemetry.queuedForRetryCount ?? 0
    );
    const durationMs = Number(telemetry.durationMs ?? 0);
    const sourceCounts = telemetry.sourceCounts || {};
    const hardGateReasons =
      telemetry.hardGateReasons || telemetry.rejectionBreakdown || {};

    await pool.query(
      `
      INSERT INTO kaisifos_scout_runs (
        mode, runner, total_fetched, canonical_dedup_saved, hard_gate_rejected,
        evaluated_count, committed_count, queued_for_retry, duration_ms,
        source_counts, hard_gate_reasons
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb)
      `,
      [
        mode,
        runner,
        totalFetched,
        canonicalDedupSaved,
        hardGateRejected,
        evaluatedCount,
        committedCount,
        queuedForRetry,
        durationMs,
        JSON.stringify(sourceCounts),
        JSON.stringify(hardGateReasons),
      ]
    );
    return true;
  } catch (err) {
    console.warn('[NeonDB] recordNeonScoutRun warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function getNeonAppliedJobs(limit = 200) {
  const pool = getPool();
  if (!pool) return [];
  try {
    await ensureNeonSchema();
    const res = await pool.query(
      `
      SELECT canonical_key, primary_id, title, company, stage
      FROM kaisifos_jobs
      WHERE stage IN ('APPLIED', 'OUTREACH_DRAFTED', 'REPLIED', 'INTERVIEW')
      ORDER BY updated_at DESC
      LIMIT $1
      `,
      [limit]
    );
    return res.rows.map((r) => ({
      canonicalKey: r.canonical_key,
      id: r.primary_id,
      title: r.title,
      company: r.company,
      status: r.stage || 'APPLIED',
    }));
  } catch (err) {
    console.warn('[NeonDB] getNeonAppliedJobs warning:', sanitizePostgresErrorMessage(err));
    return [];
  }
}

export async function getNeonTelemetrySummary() {
  const pool = getPool();
  if (!pool) return null;
  try {
    await ensureNeonSchema();
    const countsRes = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE evaluation_status NOT IN ('REJECTED_GATE', 'REJECTED_PREFILTER')) AS active_jobs,
        COUNT(*) FILTER (WHERE evaluation_status IN ('REJECTED_GATE', 'REJECTED_PREFILTER')) AS rejected_gate_jobs,
        COUNT(*) FILTER (WHERE needs_llm_retry = TRUE AND evaluation_status NOT IN ('REJECTED_GATE', 'REJECTED_PREFILTER')) AS pending_retry_jobs,
        COUNT(*) FILTER (WHERE jsonb_array_length(sources_seen) > 1) AS multi_source_merged_jobs
      FROM kaisifos_jobs
    `);
    const lastRunRes = await pool.query(`
      SELECT run_at, mode, runner, total_fetched, canonical_dedup_saved, hard_gate_rejected,
             evaluated_count, committed_count, queued_for_retry, duration_ms,
             source_counts, hard_gate_reasons
      FROM kaisifos_scout_runs
      ORDER BY id DESC
      LIMIT 1
    `);
    const c = countsRes.rows[0] || {};
    return {
      activeJobs: Number(c.active_jobs || 0),
      rejectedGateJobs: Number(c.rejected_gate_jobs || 0),
      pendingRetryJobs: Number(c.pending_retry_jobs || 0),
      multiSourceMergedJobs: Number(c.multi_source_merged_jobs || 0),
      lastRun: lastRunRes.rows[0] || null,
    };
  } catch {
    return null;
  }
}

export async function listNeonCareerSources() {
  const pool = getPool();
  if (!pool) return null;
  try {
    await ensureNeonSchema();
    const res = await pool.query(`
      SELECT id, company_name, career_url, adapter_type, adapter_config, category_tag,
             enabled, last_checked_at, last_status, last_job_count, last_error
      FROM kaisifos_sources
      ORDER BY enabled DESC, company_name ASC
      LIMIT 300
    `);
    return res.rows.map((r) => ({
      id: r.id,
      company_name: r.company_name,
      career_url: r.career_url,
      adapter_type: r.adapter_type || 'auto',
      adapter_config: r.adapter_config || {},
      category_tag: r.category_tag || 'Direct Careers',
      enabled: Boolean(r.enabled),
      last_checked_at: r.last_checked_at ? new Date(r.last_checked_at).toISOString() : null,
      last_status: r.last_status || 'pending',
      last_job_count: Number(r.last_job_count || 0),
      last_error: r.last_error || '',
    }));
  } catch (err) {
    console.warn('[NeonDB] listNeonCareerSources warning:', sanitizePostgresErrorMessage(err));
    return null;
  }
}

export async function upsertNeonCareerSource(source) {
  const pool = getPool();
  if (!pool) return false;
  try {
    await ensureNeonSchema();
    await pool.query(
      `
      INSERT INTO kaisifos_sources (
        id, company_name, career_url, adapter_type, adapter_config, category_tag,
        enabled, last_checked_at, last_status, last_job_count, last_error, updated_at
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, NOW())
      ON CONFLICT (id) DO UPDATE SET
        company_name = EXCLUDED.company_name,
        career_url = EXCLUDED.career_url,
        adapter_type = EXCLUDED.adapter_type,
        adapter_config = EXCLUDED.adapter_config,
        category_tag = EXCLUDED.category_tag,
        enabled = EXCLUDED.enabled,
        last_checked_at = COALESCE(EXCLUDED.last_checked_at, kaisifos_sources.last_checked_at),
        last_status = COALESCE(EXCLUDED.last_status, kaisifos_sources.last_status),
        last_job_count = COALESCE(EXCLUDED.last_job_count, kaisifos_sources.last_job_count),
        last_error = COALESCE(EXCLUDED.last_error, kaisifos_sources.last_error),
        updated_at = NOW()
      `,
      [
        source.id,
        source.company_name,
        source.career_url,
        source.adapter_type || 'auto',
        JSON.stringify(source.adapter_config || {}),
        source.category_tag || 'Direct Careers',
        source.enabled !== false,
        source.last_checked_at || null,
        source.last_status || 'pending',
        Number(source.last_job_count || 0),
        String(source.last_error || '').slice(0, 240),
      ]
    );
    return true;
  } catch (err) {
    console.warn('[NeonDB] upsertNeonCareerSource warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function updateNeonCareerSourceHealth(id, health) {
  const pool = getPool();
  if (!pool || !id) return false;
  try {
    await ensureNeonSchema();
    await pool.query(
      `
      UPDATE kaisifos_sources
      SET last_checked_at = NOW(),
          last_status = $2,
          last_job_count = $3,
          last_error = $4,
          adapter_type = COALESCE($5, adapter_type),
          adapter_config = COALESCE($6::jsonb, adapter_config),
          updated_at = NOW()
      WHERE id = $1
      `,
      [
        id,
        health.status || 'ok',
        Number(health.jobCount || 0),
        String(health.error || '').slice(0, 240),
        health.adapterType || null,
        health.adapterConfig ? JSON.stringify(health.adapterConfig) : null,
      ]
    );
    return true;
  } catch (err) {
    console.warn('[NeonDB] updateNeonCareerSourceHealth warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function deleteNeonCareerSource(id) {
  const pool = getPool();
  if (!pool || !id) return false;
  try {
    await ensureNeonSchema();
    const res = await pool.query(`DELETE FROM kaisifos_sources WHERE id = $1`, [id]);
    return (res.rowCount || 0) > 0;
  } catch (err) {
    console.warn('[NeonDB] deleteNeonCareerSource warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function listNeonResumes(limit = 30) {
  const pool = getPool();
  if (!pool) return null;
  const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 30)));
  try {
    await ensureNeonSchema();
    const res = await pool.query(
      `
      SELECT id, label, source_channel, raw_text, parsed_json, audit_json, overall_score, created_at, updated_at
      FROM kaisifos_resumes
      ORDER BY updated_at DESC
      LIMIT $1
      `,
      [safeLimit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      label: r.label,
      sourceChannel: r.source_channel || 'pdf_upload',
      rawText: r.raw_text || '',
      parsed: r.parsed_json && typeof r.parsed_json === 'object' ? r.parsed_json : {},
      audit: r.audit_json && typeof r.audit_json === 'object' ? r.audit_json : {},
      overallScore: Number(r.overall_score || 0),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
    }));
  } catch (err) {
    console.warn('[NeonDB] listNeonResumes warning:', sanitizePostgresErrorMessage(err));
    return null;
  }
}

export async function upsertNeonResume(record) {
  const pool = getPool();
  if (!pool || !record?.id) return false;
  try {
    await ensureNeonSchema();
    await pool.query(
      `
      INSERT INTO kaisifos_resumes (
        id, label, source_channel, raw_text, parsed_json, audit_json, overall_score, updated_at
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, NOW())
      ON CONFLICT (id) DO UPDATE SET
        label = EXCLUDED.label,
        source_channel = EXCLUDED.source_channel,
        raw_text = EXCLUDED.raw_text,
        parsed_json = EXCLUDED.parsed_json,
        audit_json = EXCLUDED.audit_json,
        overall_score = EXCLUDED.overall_score,
        updated_at = NOW()
      `,
      [
        String(record.id).slice(0, 120),
        String(record.label || 'Untitled Resume').slice(0, 120),
        String(record.sourceChannel || 'pdf_upload').slice(0, 40),
        String(record.rawText || '').slice(0, 80000),
        JSON.stringify(record.parsed || {}),
        JSON.stringify(record.audit || {}),
        Math.max(0, Math.min(100, Math.round(Number(record.overallScore || 0)))),
      ]
    );
    return true;
  } catch (err) {
    console.warn('[NeonDB] upsertNeonResume warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

export async function deleteNeonResume(id) {
  const pool = getPool();
  if (!pool || !id) return false;
  try {
    await ensureNeonSchema();
    const res = await pool.query(`DELETE FROM kaisifos_resumes WHERE id = $1`, [String(id).slice(0, 120)]);
    return (res.rowCount || 0) > 0;
  } catch (err) {
    console.warn('[NeonDB] deleteNeonResume warning:', sanitizePostgresErrorMessage(err));
    return false;
  }
}

/**
 * Durable Postgres-backed fixed-window rate limiter for serverless auth & high-risk mutations.
 * Returns null if Neon Postgres is not configured so callers fall back to memory.
 */
export async function checkNeonRateLimit(bucket, maxRequests, windowMs) {
  const pool = getPool();
  if (!pool) return null;
  try {
    await ensureNeonSchema();
    const windowSec = Math.max(1, Math.ceil(Number(windowMs) / 1000));
    const res = await pool.query(
      `
      INSERT INTO kaisifos_rate_limits (bucket, count, reset_at)
      VALUES ($1, 1, NOW() + make_interval(secs => $2))
      ON CONFLICT (bucket) DO UPDATE SET
        count = CASE
          WHEN kaisifos_rate_limits.reset_at <= NOW() THEN 1
          ELSE kaisifos_rate_limits.count + 1
        END,
        reset_at = CASE
          WHEN kaisifos_rate_limits.reset_at <= NOW() THEN NOW() + make_interval(secs => $2)
          ELSE kaisifos_rate_limits.reset_at
        END
      RETURNING count, EXTRACT(EPOCH FROM (reset_at - NOW())) AS remaining_sec
      `,
      [String(bucket).slice(0, 160), windowSec]
    );
    const row = res.rows[0];
    const count = Number(row?.count || 1);
    const retryAfterSeconds = Math.max(1, Math.ceil(Number(row?.remaining_sec || windowSec)));
    return {
      allowed: count <= maxRequests,
      remaining: Math.max(0, maxRequests - count),
      retryAfterSeconds,
    };
  } catch (err) {
    console.warn('[NeonDB] checkNeonRateLimit warning:', sanitizePostgresErrorMessage(err));
    return null;
  }
}

function cleanPlaceholderText(text) {
  return String(text || '')
    .replace(/\[Hiring Manager Name\]/gi, 'there')
    .replace(/\[(?:Your|Candidate)\s+Name\]/gi, '')
    .replace(/\b(?:backed by|with)\s+Nothing\b/gi, '')
    .replace(/\bDrove\s+Nothing\b/gi, 'Built relevant product & growth projects')
    .replace(/•\s*Nothing\b/gi, '')
    .replace(/\.{2,}/g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Safely reconciles stale unapplied NEW jobs missing from a healthy, non-truncated official ATS board scan.
 */
export async function archiveMissingOfficialBoardJobs(companyPrefixes, activeNormalizedUrls) {
  const pool = getPool();
  if (!pool || !Array.isArray(companyPrefixes) || companyPrefixes.length === 0) return 0;
  try {
    await ensureNeonSchema();
    const res = await pool.query(
      `SELECT canonical_key, apply_url FROM kaisifos_jobs WHERE stage = 'NEW' AND apply_url != ''`
    );
    const toArchive = [];
    for (const row of res.rows) {
      const normUrl = normalizeApplyUrl(row.apply_url);
      if (!normUrl) continue;
      if (companyPrefixes.some((pref) => normUrl.startsWith(pref)) && !activeNormalizedUrls.has(normUrl)) {
        toArchive.push(row.canonical_key);
      }
    }
    if (toArchive.length === 0) return 0;
    const upd = await pool.query(
      `UPDATE kaisifos_jobs SET stage = 'REJECTED', reasons = COALESCE(NULLIF(reasons, ''), 'Position removed from official ATS board.'), updated_at = NOW() WHERE canonical_key = ANY($1::text[])`,
      [toArchive]
    );
    return upd.rowCount || 0;
  } catch (err) {
    console.warn('[NeonDB] archiveMissingOfficialBoardJobs warning:', sanitizePostgresErrorMessage(err));
    return 0;
  }
}

/**
 * Idempotent workspace maintenance: deduplicates matching normalized apply URLs,
 * archives NEW jobs failing current profile eligibility or pointing to dead placeholder domains,
 * scrubs placeholder tokens ("Nothing", [Hiring Manager Name], "..") from stored drafts & profile,
 * and upgrades broken starter source URLs to verified active ATS endpoints.
 */
export async function cleanupNeonWorkspaceData(profile, options = {}) {
  const pool = getPool();
  if (!pool) {
    return {
      ok: false,
      dedupMerged: 0,
      archivedIneligible: 0,
      scrubbedDrafts: 0,
      migratedSources: 0,
      cleanedProfileMetrics: false,
      error: 'Neon Postgres is not configured.',
    };
  }
  await ensureNeonSchema();

  let dedupMerged = 0;
  let archivedIneligible = 0;
  let scrubbedDrafts = 0;
  let migratedSources = 0;
  let cleanedProfileMetrics = false;

  const stageRank = {
    REJECTED: 0,
    NEW: 1,
    OUTREACH_DRAFTED: 2,
    SHORTLISTED: 2,
    APPLIED: 3,
    GHOSTED: 3,
    REPLIED: 4,
    INTERVIEW: 5,
    OFFER: 6,
  };

  // 1. Deduplicate identical normalized apply_url rows (preserve highest stage/score)
  const jobsRes = await pool.query(
    `SELECT canonical_key, primary_id, title, company, location, salary, description_snippet,
            apply_url, score, stage, evaluation_status, reasons, dm_draft, email_draft,
            sources_seen, discovered_date
     FROM kaisifos_jobs
     ORDER BY updated_at DESC`
  );

  const byNormUrl = new Map();
  for (const row of jobsRes.rows) {
    const normUrl = normalizeApplyUrl(row.apply_url);
    if (!normUrl) continue;
    const list = byNormUrl.get(normUrl) || [];
    list.push(row);
    byNormUrl.set(normUrl, list);
  }

  for (const [, group] of byNormUrl.entries()) {
    if (group.length <= 1) continue;
    const sorted = [...group].sort((a, b) => {
      const rankDiff = (stageRank[b.stage] ?? 1) - (stageRank[a.stage] ?? 1);
      if (rankDiff !== 0) return rankDiff;
      return Number(b.score || 0) - Number(a.score || 0);
    });
    const keeper = sorted[0];
    const mergedSources = Array.isArray(keeper.sources_seen) ? [...keeper.sources_seen] : [];
    const seenKeys = new Set(mergedSources.map((s) => `${s.source}::${s.url}`));
    const dupKeys = [];
    for (const dup of sorted.slice(1)) {
      dupKeys.push(dup.canonical_key);
      for (const s of Array.isArray(dup.sources_seen) ? dup.sources_seen : []) {
        const k = `${s.source}::${s.url}`;
        if (!seenKeys.has(k)) {
          seenKeys.add(k);
          mergedSources.push(s);
        }
      }
    }
    if (dupKeys.length > 0) {
      await pool.query(
        `UPDATE kaisifos_jobs SET sources_seen = $2::jsonb, updated_at = NOW() WHERE canonical_key = $1`,
        [keeper.canonical_key, JSON.stringify(mergedSources)]
      );
      await pool.query(`DELETE FROM kaisifos_jobs WHERE canonical_key = ANY($1::text[])`, [dupKeys]);
      dedupMerged += dupKeys.length;
    }
  }

  // 2. Scrub placeholder strings from stored jobs and archive invalid/ineligible NEW listings
  const remainingJobs = await pool.query(
    `SELECT canonical_key, title, company, location, salary, description_snippet, apply_url,
            stage, evaluation_status, reasons, dm_draft, email_draft
     FROM kaisifos_jobs`
  );

  for (const row of remainingJobs.rows) {
    const cleanDm = cleanPlaceholderText(row.dm_draft);
    const cleanEmail = cleanPlaceholderText(row.email_draft);
    const cleanReasons = cleanPlaceholderText(row.reasons);
    const hasDraftChange =
      cleanDm !== String(row.dm_draft || '') ||
      cleanEmail !== String(row.email_draft || '') ||
      cleanReasons !== String(row.reasons || '');

    let shouldArchive = false;
    let archiveReason = '';

    if (row.stage === 'NEW' && row.evaluation_status !== 'REJECTED_GATE' && options.archiveIneligibleNew !== false) {
      if (/example\.com|placeholder/i.test(String(row.apply_url || ''))) {
        shouldArchive = true;
        archiveReason = 'Archived placeholder example.com URL.';
      } else if (profile) {
        const check = evaluateHardEligibility(
          {
            title: row.title,
            company: row.company,
            location: row.location,
            salary: row.salary,
            description: row.description_snippet || `${row.title} at ${row.company} (${row.location})`,
          },
          profile
        );
        if (!check.eligible) {
          shouldArchive = true;
          archiveReason = check.reasons?.[0] || 'Ineligible under current profile scope.';
        }
      }
    }

    if (shouldArchive) {
      await pool.query(
        `UPDATE kaisifos_jobs
         SET stage = 'REJECTED', reasons = $2, dm_draft = $3, email_draft = $4, updated_at = NOW()
         WHERE canonical_key = $1`,
        [row.canonical_key, archiveReason || cleanReasons, cleanDm, cleanEmail]
      );
      archivedIneligible += 1;
      if (hasDraftChange) scrubbedDrafts += 1;
    } else if (hasDraftChange) {
      await pool.query(
        `UPDATE kaisifos_jobs
         SET reasons = $2, dm_draft = $3, email_draft = $4, updated_at = NOW()
         WHERE canonical_key = $1`,
        [row.canonical_key, cleanReasons, cleanDm, cleanEmail]
      );
      scrubbedDrafts += 1;
    }
  }

  // 3. Upgrade known dead career source URLs to verified live ATS endpoints
  const sourceMigrations = [
    [
      'https://boards.greenhouse.io/razorpay',
      'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited',
      'greenhouse',
      { slug: 'razorpaysoftwareprivatelimited' },
    ],
    [
      'https://boards.greenhouse.io/postman',
      'https://postman.wd108.myworkdayjobs.com/careers',
      'workday',
      { tenant: 'postman', host: 'wd108', site: 'careers' },
    ],
    [
      'https://boards.greenhouse.io/browserstack',
      'https://browserstack.wd3.myworkdayjobs.com/External',
      'workday',
      { tenant: 'browserstack', host: 'wd3', site: 'External' },
    ],
    [
      'https://boards.greenhouse.io/phonepe',
      'https://jobs.smartrecruiters.com/PhonePe',
      'smartrecruiters',
      { slug: 'PhonePe' },
    ],
    ['https://www.keka.com/careers', 'https://hr.keka.com/careers', 'keka_darwinbox', {}],
    ['https://apply.workable.com/raycast', 'https://app.ashbyhq.com/raycast', 'ashby', { slug: 'raycast' }],
  ];
  for (const [oldUrl, newUrl, adapterType, adapterConfig] of sourceMigrations) {
    const upd = await pool.query(
      `UPDATE kaisifos_sources
       SET career_url = $2, adapter_type = $3, adapter_config = $4::jsonb, last_status = 'pending', last_error = '', updated_at = NOW()
       WHERE lower(rtrim(career_url, '/')) = lower($1)`,
      [oldUrl, newUrl, adapterType, JSON.stringify(adapterConfig)]
    );
    migratedSources += upd.rowCount || 0;
  }

  // 4. Clean stored profile ("Nothing" in key_metrics + open_to_relocation/geo_scope alignment)
  const profRes = await pool.query(`SELECT profile_json FROM kaisifos_profile WHERE id = 1`);
  if (profRes.rows[0]?.profile_json && typeof profRes.rows[0].profile_json === 'object') {
    const pj = { ...profRes.rows[0].profile_json };
    const origMetrics = Array.isArray(pj.key_metrics) ? pj.key_metrics : [];
    const cleanedMetrics = origMetrics.filter(
      (m) =>
        typeof m === 'string' &&
        m.trim().length >= 4 &&
        !/^(?:nothing|none|n\/?a|na|tbd|null|nil|undefined|todo|unknown|no\s+metrics?|-+|verified profile proof|verified product & growth metrics|end-to-end execution velocity)$/i.test(
          m.trim()
        )
    );
    if (cleanedMetrics.length !== origMetrics.length) {
      pj.key_metrics = cleanedMetrics;
      cleanedProfileMetrics = true;
    }
    const existingScope = typeof pj.geo_scope === 'string' ? pj.geo_scope : '';
    const allowsRelocation =
      existingScope === 'relocate_india' ||
      existingScope === 'global_remote' ||
      existingScope === 'worldwide_relocate';
    if (pj.open_to_relocation === true && pj.relocation_preference?.willing === false && !allowsRelocation) {
      pj.open_to_relocation = false;
      if (!existingScope) pj.geo_scope = 'target_cities_and_india_remote';
      cleanedProfileMetrics = true;
    }
    if (cleanedProfileMetrics) {
      await pool.query(`UPDATE kaisifos_profile SET profile_json = $1::jsonb, updated_at = NOW() WHERE id = 1`, [
        JSON.stringify(pj),
      ]);
    }
  }

  return {
    ok: true,
    dedupMerged,
    archivedIneligible,
    scrubbedDrafts,
    migratedSources,
    cleanedProfileMetrics,
  };
}

/**
 * Private original Resume PDF vault stored in Neon Postgres (`<= 2 MB`, `%PDF-` verified).
 * Powers 1-click Download Resume PDF inside every job drawer for Greenhouse/Lever/Ashby uploads.
 */
export async function saveNeonResumeFile({ filename, mimeType = 'application/pdf', sizeBytes = 0, dataBase64 }) {
  const pool = getNeonPool();
  if (!pool || !(await ensureNeonSchema())) return false;
  await pool.query(
    `INSERT INTO kaisifos_resume_files (id, filename, mime_type, size_bytes, data_base64, updated_at)
     VALUES (1, $1, $2, $3, $4, NOW())
     ON CONFLICT (id) DO UPDATE SET
       filename = EXCLUDED.filename,
       mime_type = EXCLUDED.mime_type,
       size_bytes = EXCLUDED.size_bytes,
       data_base64 = EXCLUDED.data_base64,
       updated_at = NOW()`,
    [
      String(filename || 'resume.pdf').replace(/[^\w.\-\s()]/g, '').slice(0, 120) || 'resume.pdf',
      String(mimeType || 'application/pdf').slice(0, 60),
      Math.max(0, Number(sizeBytes) || 0),
      String(dataBase64 || ''),
    ]
  );
  return true;
}

export async function getNeonResumeFileMeta() {
  const pool = getNeonPool();
  if (!pool || !(await ensureNeonSchema())) return null;
  try {
    const res = await pool.query(
      `SELECT filename, mime_type, size_bytes, updated_at FROM kaisifos_resume_files WHERE id = 1`
    );
    const row = res.rows[0];
    if (!row) return { exists: false };
    return {
      exists: true,
      filename: String(row.filename || 'resume.pdf'),
      mimeType: String(row.mime_type || 'application/pdf'),
      sizeBytes: Number(row.size_bytes || 0),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  } catch {
    return null;
  }
}

export async function getNeonResumeFile() {
  const pool = getNeonPool();
  if (!pool || !(await ensureNeonSchema())) return null;
  const res = await pool.query(
    `SELECT filename, mime_type, size_bytes, data_base64, updated_at FROM kaisifos_resume_files WHERE id = 1`
  );
  const row = res.rows[0];
  if (!row || !row.data_base64) return null;
  return {
    filename: String(row.filename || 'resume.pdf'),
    mimeType: String(row.mime_type || 'application/pdf'),
    sizeBytes: Number(row.size_bytes || 0),
    dataBase64: String(row.data_base64),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function deleteNeonResumeFile() {
  const pool = getNeonPool();
  if (!pool || !(await ensureNeonSchema())) return false;
  await pool.query(`DELETE FROM kaisifos_resume_files WHERE id = 1`);
  return true;
}


