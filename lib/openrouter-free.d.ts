export interface OpenRouterFreeModelInfo {
  id: string;
  name: string;
  contextLength: number;
  supportsJsonFormat: boolean;
  rank: number;
}

export interface OpenRouterFreeCallResult<T = Record<string, unknown>> {
  ok: boolean;
  status: string;
  data?: T;
  modelUsed?: string;
  engineLabel?: string;
  triedModels: string[];
  catalogueCount: number;
  catalogueSource?: string;
  latencyMs?: number;
  totalMs?: number;
  error?: string;
}

export interface OpenRouterModelTelemetry {
  model: string;
  attempts: number;
  ok: number;
  rateLimited: number;
  timeouts: number;
  errors: number;
  lastLatencyMs: number;
  lastStatus: string;
  lastError: string;
  lastSeenAt: string;
}

export interface OpenRouterFreePoolSnapshot {
  configured: boolean;
  authBlocked: boolean;
  catalogueSource: string;
  cachedFreeModelCount: number;
  topModels: string[];
  coolingDown: Array<{ id: string; reason: string; retryInSec: number }>;
  lastSuccessfulModel?: string | null;
  lastRunAt?: string | null;
  telemetry?: OpenRouterModelTelemetry[];
}

export interface OpenRouterLiveProbeResult {
  ok: boolean;
  configured: boolean;
  catalogueSource: string;
  freeModelCount: number;
  sampleModels: string[];
  modelUsed?: string | null;
  latencyMs?: number;
  triedModels?: string[];
  error?: string | null;
}

export declare const SEED_FREE_OPENROUTER_MODELS: string[];
export declare function resetOpenRouterFreeState(): void;
export declare function isStrictlyFreeOpenRouterModel(entry: unknown): boolean;
export declare function getLiveOpenRouterFreeModels(options?: {
  forceRefresh?: boolean;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<{
  models: OpenRouterFreeModelInfo[];
  source: string;
  fetchedAt: number;
}>;
export declare function getOpenRouterFreePoolSnapshot(): OpenRouterFreePoolSnapshot;
export declare function callOpenRouterFreeJson<T = Record<string, unknown>>(params: {
  prompt: string;
  systemInstruction?: string;
  apiKey?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  totalBudgetMs?: number;
  maxTokens?: number;
  temperature?: number;
  appTitle?: string;
  validate?: (data: T) => boolean;
}): Promise<OpenRouterFreeCallResult<T>>;
export declare function probeOpenRouterFreePool(): Promise<OpenRouterLiveProbeResult>;
