/**
 * OpenRouter Free-Only Dynamic Catalogue & Auto-Fallback Engine
 *
 * Guarantees $0 spend:
 * 1. Fetches live models from https://openrouter.ai/api/v1/models (30-min cache).
 * 2. Strictly filters to zero-cost models (pricing.prompt === 0 && pricing.completion === 0, or :free / openrouter/free).
 * 3. Tracks per-model runtime cooldowns on 429 / 404 / 5xx / malformed JSON.
 * 4. Automatically rotates through healthy live free models on every request, ending with openrouter/free.
 */

const CATALOGUE_URL = 'https://openrouter.ai/api/v1/models';
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const CATALOGUE_TTL_MS = 30 * 60 * 1000;
const MODEL_TRANSIENT_COOLDOWN_MS = 90 * 1000;
const MODEL_GONE_COOLDOWN_MS = 30 * 60 * 1000;

export const SEED_FREE_OPENROUTER_MODELS = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'google/gemma-3-27b-it:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
  'nvidia/nemotron-3-nano-30b-a3b:free',
  'qwen/qwen3-next-80b-a3b-instruct:free',
  'openrouter/free',
];

let cachedCatalogue = {
  models: [],
  fetchedAt: 0,
  source: 'seed',
};

const modelCooldowns = new Map();
const modelTelemetry = new Map();
let lastSuccessfulModelId = null;
let lastPoolRunAt = null;
let authCooldownUntil = 0;
let inFlightCataloguePromise = null;

function recordModelOutcome(modelId, outcome, { latencyMs = 0, status = '', error = '' } = {}) {
  if (!modelId) return;
  const now = new Date().toISOString();
  lastPoolRunAt = now;
  const prev = modelTelemetry.get(modelId) || {
    model: modelId,
    attempts: 0,
    ok: 0,
    rateLimited: 0,
    timeouts: 0,
    errors: 0,
    lastLatencyMs: 0,
    lastStatus: '',
    lastError: '',
    lastSeenAt: now,
  };
  prev.attempts += 1;
  if (outcome === 'ok') {
    prev.ok += 1;
    prev.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    prev.lastStatus = 'ok';
    prev.lastError = '';
    lastSuccessfulModelId = modelId;
  } else if (outcome === '429') {
    prev.rateLimited += 1;
    prev.lastStatus = 'HTTP 429';
    prev.lastError = String(error || 'rate limited').slice(0, 80);
  } else if (outcome === 'timeout') {
    prev.timeouts += 1;
    prev.lastStatus = 'timeout';
    prev.lastError = String(error || 'timed out').slice(0, 80);
  } else {
    prev.errors += 1;
    prev.lastStatus = String(status || 'error').slice(0, 32);
    prev.lastError = String(error || 'request failed').slice(0, 80);
  }
  prev.lastSeenAt = now;
  modelTelemetry.set(modelId, prev);
  if (modelTelemetry.size > 24) {
    const oldestKey = modelTelemetry.keys().next().value;
    if (oldestKey) modelTelemetry.delete(oldestKey);
  }
}

export function resetOpenRouterFreeState() {
  cachedCatalogue = { models: [], fetchedAt: 0, source: 'seed' };
  modelCooldowns.clear();
  modelTelemetry.clear();
  lastSuccessfulModelId = null;
  lastPoolRunAt = null;
  authCooldownUntil = 0;
  inFlightCataloguePromise = null;
}

export function isStrictlyFreeOpenRouterModel(entry) {
  if (!entry) return false;
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    return trimmed === 'openrouter/free' || trimmed.endsWith(':free');
  }
  const id = String(entry.id || '').trim();
  if (!id) return false;

  // If pricing metadata is present, BOTH prompt and completion MUST strictly equal 0
  const pricing = entry.pricing;
  if (pricing && typeof pricing === 'object') {
    const promptCost = Number(pricing.prompt);
    const completionCost = Number(pricing.completion);
    if (
      Number.isFinite(promptCost) &&
      Number.isFinite(completionCost) &&
      promptCost === 0 &&
      completionCost === 0
    ) {
      return true;
    }
    return false;
  }

  if (id === 'openrouter/free') return true;
  if (id.endsWith(':free')) return true;
  return false;
}

function isUsableTextModel(entry) {
  const id = String(entry?.id || '').toLowerCase();
  if (!id) return false;
  if (id === 'openrouter/free') return true;
  if (/\b(embed|embedding|whisper|tts|audio|moderation|guard|vision-only|image|flux|dall-e|sora)\b/.test(id)) {
    return false;
  }
  const modality = String(entry?.architecture?.modality || '').toLowerCase();
  if (modality && !modality.includes('text')) return false;
  const outMod = Array.isArray(entry?.architecture?.output_modalities)
    ? entry.architecture.output_modalities.map((m) => String(m).toLowerCase())
    : null;
  if (outMod && outMod.length > 0 && !outMod.includes('text')) return false;
  return true;
}

function scoreFreeModelCandidate(entry) {
  const id = String(entry?.id || '').toLowerCase();
  if (id === 'openrouter/free') return 10; // Always keep openrouter/free as smart final hop
  let score = 50;
  const ctx = Number(entry?.context_length || 0);
  if (ctx >= 128000) score += 22;
  else if (ctx >= 64000) score += 16;
  else if (ctx >= 32000) score += 10;
  else if (ctx >= 16000) score += 5;

  const params = Array.isArray(entry?.supported_parameters)
    ? entry.supported_parameters.map((p) => String(p).toLowerCase())
    : [];
  if (params.includes('response_format') || params.includes('structured_outputs')) {
    score += 18;
  }

  if (/llama-3\.3-70b|qwen-2\.5-72b|gemma-3-27b|mistral-small-3|gpt-oss|nemotron|glm-4/.test(id)) {
    score += 20;
  }
  if (/instruct|chat/.test(id)) score += 6;
  // Demote slow reasoning/thinking/massive-parameter models so interactive Vercel routes never time out waiting
  if (/(?:^|[-/_])(r1|qwq|reasoner|o1|o3)(?:$|[-/_:])|thinking/.test(id)) {
    score -= 40;
  }
  if (/ultra|120b|405b/.test(id)) {
    score -= 18;
  }
  if (/nano|mini|1b|3b|4b|7b|8b/.test(id)) score -= 6;
  if (/:free$/.test(id)) score += 4;
  return score;
}

function isModelInCooldown(modelId) {
  const info = modelCooldowns.get(modelId);
  if (!info) return false;
  if (Date.now() < info.until) return true;
  modelCooldowns.delete(modelId);
  return false;
}

function markModelCooldown(modelId, reason, permanentish = false) {
  if (!modelId || modelId === 'openrouter/free') return;
  modelCooldowns.set(modelId, {
    until: Date.now() + (permanentish ? MODEL_GONE_COOLDOWN_MS : MODEL_TRANSIENT_COOLDOWN_MS),
    reason: String(reason || 'error').slice(0, 80),
  });
}

function markModelHealthy(modelId) {
  if (modelId) modelCooldowns.delete(modelId);
}

export async function getLiveOpenRouterFreeModels(options = {}) {
  const forceRefresh = Boolean(options?.forceRefresh);
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedCatalogue.models.length > 0 &&
    now - cachedCatalogue.fetchedAt < CATALOGUE_TTL_MS
  ) {
    return {
      models: cachedCatalogue.models,
      source: cachedCatalogue.source,
      fetchedAt: cachedCatalogue.fetchedAt,
    };
  }

  if (!forceRefresh && inFlightCataloguePromise) {
    return inFlightCataloguePromise;
  }

  const fetchTask = (async () => {
    try {
      const headers = {
        Accept: 'application/json',
      };
      const apiKey = String(options?.apiKey || process.env.OPENROUTER_API_KEY || '').trim();
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const res = await fetch(CATALOGUE_URL, {
        headers,
        signal: AbortSignal.timeout(Math.max(1200, Math.min(4000, Number(options?.timeoutMs) || 2500))),
      });
      if (!res.ok) {
        throw new Error(`OpenRouter catalogue HTTP ${res.status}`);
      }
      const payload = await res.json();
      const rawList = Array.isArray(payload?.data) ? payload.data : [];
      const freeEntries = rawList
        .filter((entry) => isStrictlyFreeOpenRouterModel(entry) && isUsableTextModel(entry))
        .map((entry) => ({
          id: String(entry.id).trim(),
          name: String(entry.name || entry.id).trim(),
          contextLength: Number(entry.context_length || 0),
          verifiedFree: true,
          supportsJsonFormat:
            Array.isArray(entry.supported_parameters) &&
            (entry.supported_parameters.includes('response_format') ||
              entry.supported_parameters.includes('structured_outputs')),
          rank: scoreFreeModelCandidate(entry),
        }))
        .sort((a, b) => b.rank - a.rank);

      const deduped = [];
      const seen = new Set();
      for (const item of freeEntries) {
        if (item.id === 'openrouter/free') continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        deduped.push(item);
      }

      // Always append openrouter/free smart auto-router as the final guaranteed zero-cost hop
      deduped.push({
        id: 'openrouter/free',
        name: 'OpenRouter Free Auto-Router',
        contextLength: 128000,
        verifiedFree: true,
        supportsJsonFormat: true,
        rank: 10,
      });

      if (deduped.length > 1) {
        cachedCatalogue = {
          models: deduped,
          fetchedAt: Date.now(),
          source: 'live-catalogue',
        };
        return {
          models: deduped,
          source: 'live-catalogue',
          fetchedAt: cachedCatalogue.fetchedAt,
        };
      }
    } catch {
      // Fall back to curated zero-cost seed list if catalogue fetch fails
    }

    const seedList = SEED_FREE_OPENROUTER_MODELS.map((id, idx) => ({
      id,
      name: id,
      contextLength: 64000,
      verifiedFree: true,
      supportsJsonFormat: true,
      rank: 100 - idx * 5,
    }));

    if (cachedCatalogue.models.length === 0) {
      cachedCatalogue = {
        models: seedList,
        fetchedAt: Date.now(),
        source: 'seed-fallback',
      };
    }
    return {
      models: cachedCatalogue.models,
      source: cachedCatalogue.source,
      fetchedAt: cachedCatalogue.fetchedAt,
    };
  })();

  inFlightCataloguePromise = fetchTask;
  try {
    return await fetchTask;
  } finally {
    if (inFlightCataloguePromise === fetchTask) {
      inFlightCataloguePromise = null;
    }
  }
}

function extractLooseJson(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const candidate = cleaned
        .slice(firstBrace, lastBrace + 1)
        .replace(/,\s*([}\]])/g, '$1');
      try {
        return JSON.parse(candidate);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function getOpenRouterFreePoolSnapshot() {
  const apiKey = String(process.env.OPENROUTER_API_KEY || '').trim();
  const cooldownEntries = [];
  for (const [id, info] of modelCooldowns.entries()) {
    if (Date.now() < info.until) {
      cooldownEntries.push({
        id,
        reason: info.reason,
        retryInSec: Math.max(1, Math.ceil((info.until - Date.now()) / 1000)),
      });
    }
  }
  return {
    configured: Boolean(apiKey),
    authBlocked: Date.now() < authCooldownUntil,
    catalogueSource: cachedCatalogue.source,
    cachedFreeModelCount: cachedCatalogue.models.length,
    topModels: cachedCatalogue.models.slice(0, 6).map((m) => m.id),
    coolingDown: cooldownEntries,
    lastSuccessfulModel: lastSuccessfulModelId,
    lastRunAt: lastPoolRunAt,
    telemetry: Array.from(modelTelemetry.values()).sort((a, b) =>
      String(b.lastSeenAt).localeCompare(String(a.lastSeenAt))
    ),
  };
}

/**
 * Executes a structured JSON completion across OpenRouter's live free-only catalogue.
 * Automatically rotates through healthy zero-cost models on every 429/404/5xx/timeout/invalid-JSON.
 */
export async function callOpenRouterFreeJson({
  prompt,
  systemInstruction = 'You are a precise assistant. Return strictly valid JSON with no markdown fences.',
  apiKey: explicitApiKey,
  maxAttempts = 4,
  timeoutMs = 7000,
  totalBudgetMs = 9500,
  maxTokens = 1400,
  temperature = 0.1,
  appTitle = 'KaisifOS Job Workspace',
  validate,
}) {
  const apiKey = String(explicitApiKey || process.env.OPENROUTER_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 'unconfigured',
      triedModels: [],
      catalogueCount: 0,
      error: 'OPENROUTER_API_KEY is not configured.',
    };
  }

  if (Date.now() < authCooldownUntil) {
    return {
      ok: false,
      status: 'auth-cooldown',
      triedModels: [],
      catalogueCount: cachedCatalogue.models.length,
      error: 'OpenRouter API key rejected recently (cooling down).',
    };
  }

  const startAll = Date.now();
  const safeTotalBudgetMs = Math.max(2500, Math.min(45000, Number(totalBudgetMs) || 12000));
  const deadline = startAll + safeTotalBudgetMs;

  const catalogueTimeout = Math.max(900, Math.min(1500, Math.floor(safeTotalBudgetMs * 0.16)));
  const catalogue = await getLiveOpenRouterFreeModels({ apiKey, timeoutMs: catalogueTimeout });
  const preferredOverride = String(process.env.OPENROUTER_FREE_MODEL || '').trim();

  const ordered = [];
  const added = new Set();

  // Optional user pin ONLY if strictly free
  if (preferredOverride && isStrictlyFreeOpenRouterModel(preferredOverride)) {
    ordered.push({ id: preferredOverride, verifiedFree: true, supportsJsonFormat: true });
    added.add(preferredOverride);
  }

  const isFreeCandidate = (m) => Boolean(m?.verifiedFree || isStrictlyFreeOpenRouterModel(m?.id));
  const healthy = catalogue.models.filter(
    (m) => m.id !== 'openrouter/free' && !isModelInCooldown(m.id) && isFreeCandidate(m)
  );
  const cooling = catalogue.models.filter(
    (m) => m.id !== 'openrouter/free' && isModelInCooldown(m.id) && isFreeCandidate(m)
  );

  for (const m of [...healthy, ...cooling]) {
    if (added.has(m.id)) continue;
    ordered.push(m);
    added.add(m.id);
    if (ordered.length >= Math.max(1, maxAttempts - 1)) break;
  }

  if (!added.has('openrouter/free')) {
    ordered.push({ id: 'openrouter/free', verifiedFree: true, supportsJsonFormat: true });
  }

  const appUrl = String(process.env.APP_URL || '').trim() || 'https://kaisif-tech.vercel.app';
  const triedModels = [];
  let lastError = 'All free models in OpenRouter catalogue failed.';

  for (let i = 0; i < ordered.length; i++) {
    const remainingBeforeAttempt = deadline - Date.now();
    if (remainingBeforeAttempt < 1200) {
      lastError = `OpenRouter free budget reached (${safeTotalBudgetMs}ms); falling back cleanly.`;
      break;
    }

    const candidate = ordered[i];
    const modelId = candidate.id;
    if (!isFreeCandidate(candidate)) continue;

    // Pair with next strictly-free backup model inside OpenRouter's native `models` fallback array
    const nextFreeBackups = ordered
      .slice(i + 1, i + 3)
      .filter((m) => isFreeCandidate(m))
      .map((m) => m.id);

    const attemptPayload = (includeJsonFormat) => ({
      model: modelId,
      ...(nextFreeBackups.length > 0 && modelId !== 'openrouter/free'
        ? { models: [modelId, ...nextFreeBackups] }
        : {}),
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: prompt },
      ],
      ...(includeJsonFormat ? { response_format: { type: 'json_object' } } : {}),
      max_tokens: maxTokens,
      temperature,
    });

    triedModels.push(modelId);
    const t0 = Date.now();
    const attemptTimeout = Math.max(1200, Math.min(timeoutMs, remainingBeforeAttempt));

    try {
      let res = await fetch(CHAT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': appUrl,
          'X-Title': appTitle,
        },
        body: JSON.stringify(attemptPayload(candidate.supportsJsonFormat !== false)),
        signal: AbortSignal.timeout(attemptTimeout),
      });

      // Some free models return 400 when response_format=json_object is passed; retry once without it if budget allows
      if (res.status === 400 && candidate.supportsJsonFormat !== false) {
        const remainingForRetry = deadline - Date.now();
        if (remainingForRetry >= 1500) {
          res = await fetch(CHAT_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
              'HTTP-Referer': appUrl,
              'X-Title': appTitle,
            },
            body: JSON.stringify(attemptPayload(false)),
            signal: AbortSignal.timeout(Math.min(timeoutMs, remainingForRetry)),
          });
        }
      }

      if (res.status === 401 || res.status === 403) {
        authCooldownUntil = Date.now() + 10 * 60 * 1000;
        lastError = `OpenRouter key rejected (HTTP ${res.status}).`;
        return {
          ok: false,
          status: `auth-error-${res.status}`,
          triedModels,
          catalogueCount: catalogue.models.length,
          error: lastError,
        };
      }

      if (res.status === 402) {
        // Provider switched pricing or credits required on this model — skip it and keep rotating free models
        lastError = `${modelId} requires paid credits (HTTP 402), rotating to next free model`;
        recordModelOutcome(modelId, 'error', { status: 'HTTP 402', error: 'paid model skipped' });
        markModelCooldown(modelId, 'HTTP 402', true);
        continue;
      }

      if (!res.ok) {
        lastError = `${modelId} HTTP ${res.status}`;
        recordModelOutcome(modelId, res.status === 429 ? '429' : 'error', {
          status: `HTTP ${res.status}`,
          error: lastError,
        });
        markModelCooldown(modelId, `HTTP ${res.status}`, res.status === 404);
        continue;
      }

      const body = await res.json();
      const content = body?.choices?.[0]?.message?.content || '';
      const parsed = extractLooseJson(content);
      const isValid = parsed && (typeof validate === 'function' ? validate(parsed) : true);

      if (isValid) {
        const resolvedModel = String(body?.model || modelId).trim();
        const elapsed = Date.now() - t0;
        recordModelOutcome(resolvedModel, 'ok', { latencyMs: elapsed });
        markModelHealthy(modelId);
        return {
          ok: true,
          status: `ok (${resolvedModel})`,
          data: parsed,
          modelUsed: resolvedModel,
          engineLabel: `OpenRouter Free (${resolvedModel})`,
          triedModels,
          catalogueCount: catalogue.models.length,
          catalogueSource: catalogue.source,
          latencyMs: elapsed,
          totalMs: Date.now() - startAll,
        };
      }

      lastError = `${modelId} returned invalid JSON`;
      recordModelOutcome(modelId, 'error', { status: 'invalid-json', error: 'invalid JSON payload' });
      markModelCooldown(modelId, 'invalid-json', false);
    } catch (err) {
      const msg = String(err?.message || err || 'request failed').slice(0, 80);
      lastError = `${modelId}: ${msg}`;
      const isTimeout = /timeout|aborted/i.test(msg);
      recordModelOutcome(modelId, isTimeout ? 'timeout' : 'error', { status: isTimeout ? 'timeout' : 'error', error: msg });
      markModelCooldown(modelId, msg, false);
    }
  }

  return {
    ok: false,
    status: `exhausted (${triedModels.length} free models tried)`,
    triedModels,
    catalogueCount: catalogue.models.length,
    catalogueSource: catalogue.source,
    error: lastError,
    totalMs: Date.now() - startAll,
  };
}

export async function probeOpenRouterFreePool() {
  const apiKey = String(process.env.OPENROUTER_API_KEY || '').trim();
  const catalogue = await getLiveOpenRouterFreeModels({ forceRefresh: true });
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      catalogueSource: catalogue.source,
      freeModelCount: catalogue.models.length,
      sampleModels: catalogue.models.slice(0, 6).map((m) => m.id),
      error: 'Add OPENROUTER_API_KEY in environment settings to enable free AI models.',
    };
  }

  const result = await callOpenRouterFreeJson({
    prompt: 'Return JSON: {"ok": true, "status": "ready"}',
    systemInstruction: 'Output strictly valid JSON: {"ok": true, "status": "ready"}',
    maxAttempts: 4,
    timeoutMs: 9000,
    validate: (d) => Boolean(d && typeof d === 'object' && d.ok === true),
  });

  return {
    ok: result.ok,
    configured: true,
    catalogueSource: catalogue.source,
    freeModelCount: catalogue.models.length,
    sampleModels: catalogue.models.slice(0, 6).map((m) => m.id),
    modelUsed: result.modelUsed || null,
    latencyMs: result.latencyMs || result.totalMs || 0,
    triedModels: result.triedModels,
    error: result.ok ? null : result.error,
  };
}
