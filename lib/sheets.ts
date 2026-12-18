import { google, sheets_v4 } from 'googleapis';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildCanonicalJobKey, getSourceUrlPriority, parseIsoDateTimestamp, sanitizeHttpUrl } from './utils';
import {
  isNeonPostgresConfigured,
  getNeonPipelineJobs,
  getNeonAppliedJobs,
  upsertNeonCanonicalJob,
  updateNeonJobFields,
  batchUpdateNeonJobStage,
  getNeonTelemetrySummary,
} from './neon-db.js';

import type { JdClauses } from './jd-extractor.js';

export {
  isNeonPostgresConfigured,
  getNeonPipelineJobs,
  getNeonAppliedJobs,
  upsertNeonCanonicalJob,
  updateNeonJobFields,
  batchUpdateNeonJobStage,
  getNeonTelemetrySummary,
};

export interface StoredJobRecord {
  date?: string;
  daysAgo?: number;
  id: string;
  canonicalKey?: string;
  title: string;
  company: string;
  location?: string;
  salary?: string;
  score: number;
  reasons: string;
  gap: string;
  url: string;
  dm: string;
  emailDraft?: string;
  resumeAngle: string;
  status: string;
  evaluationStatus?: string;
  needsLlmRetry?: boolean;
  sourcesSeen?: Array<{ source: string; url: string; id?: string; seenAt?: string }>;
  appliedAt?: string | null;
  lastFollowUpAt?: string | null;
  followUpCount?: number;
  lastReplySummary?: string;
  lastReplyClassification?: string;
  descriptionSnippet?: string;
  subscores?: Record<string, unknown>;
  jdClauses?: JdClauses;
}

export type RuntimeStorageMode = 'custom-dir' | 'local-disk' | 'ephemeral-tmp' | 'read-only';

export interface StorageHealthInfo {
  storageMode: 'neon-postgres' | 'cloud-sheets' | 'local-disk' | 'ephemeral-tmp' | 'read-only';
  localWritable: boolean;
  ephemeralFallback: boolean;
  neonConfigured: boolean;
  cloudConfigured: boolean;
  cloudError?: string;
  resolvedDataDir: string;
}

const BUNDLED_DATA_DIR = path.join(process.cwd(), 'data');
const TMP_DATA_DIR = path.join(os.tmpdir(), 'kaisifos-data');

const bootstrappedSheets = new Set<string>();
const bootstrapInFlight = new Map<string, Promise<void>>();

/**
 * Checks whether a directory exists (or can be created) and accepts file writes.
 */
export function isDirectoryWritable(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    const probePath = path.join(
      dirPath,
      `.write-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    );
    fs.writeFileSync(probePath, 'ok', 'utf8');
    fs.unlinkSync(probePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the highest-priority writable data directory:
 * 1. KAISIFOS_DATA_DIR (explicit user/container volume override)
 * 2. <cwd>/data (standard writable Node/dev server)
 * 3. <os.tmpdir()>/kaisifos-data (serverless / Cloud Run read-only container fallback)
 */
export function resolveRuntimeDataDir(): {
  dir: string;
  mode: RuntimeStorageMode;
  writable: boolean;
} {
  const customDir = process.env.KAISIFOS_DATA_DIR?.trim();
  if (customDir) {
    const resolved = path.resolve(customDir);
    if (isDirectoryWritable(resolved)) {
      return { dir: resolved, mode: 'custom-dir', writable: true };
    }
  }

  if (isDirectoryWritable(BUNDLED_DATA_DIR)) {
    return { dir: BUNDLED_DATA_DIR, mode: 'local-disk', writable: true };
  }

  if (isDirectoryWritable(TMP_DATA_DIR)) {
    return { dir: TMP_DATA_DIR, mode: 'ephemeral-tmp', writable: true };
  }

  return { dir: BUNDLED_DATA_DIR, mode: 'read-only', writable: false };
}

/**
 * Resolves the best path to READ a persisted JSON file from.
 * Prefers custom override / writable /tmp overlay if present & newer than bundled copy.
 */
export function resolveReadableFilePath(filename: string): string | null {
  const candidates: string[] = [];
  const customDir = process.env.KAISIFOS_DATA_DIR?.trim();
  if (customDir) {
    candidates.push(path.join(path.resolve(customDir), filename));
  }

  const tmpFile = path.join(TMP_DATA_DIR, filename);
  const bundledFile = path.join(BUNDLED_DATA_DIR, filename);

  const tmpExists = fs.existsSync(tmpFile);
  const bundledExists = fs.existsSync(bundledFile);

  if (tmpExists && bundledExists) {
    try {
      const tmpMtime = fs.statSync(tmpFile).mtimeMs;
      const bundledMtime = fs.statSync(bundledFile).mtimeMs;
      if (tmpMtime >= bundledMtime || !isDirectoryWritable(BUNDLED_DATA_DIR)) {
        candidates.push(tmpFile, bundledFile);
      } else {
        candidates.push(bundledFile, tmpFile);
      }
    } catch {
      candidates.push(tmpFile, bundledFile);
    }
  } else {
    if (tmpExists) candidates.push(tmpFile);
    if (bundledExists) candidates.push(bundledFile);
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  const exampleCandidate = path.join(
    BUNDLED_DATA_DIR,
    filename.replace(/\.json$/i, '.example.json')
  );
  if (fs.existsSync(exampleCandidate)) {
    return exampleCandidate;
  }
  return null;
}

/**
 * Resolves the writable target path for a file and seeds it from bundled data if moving into /tmp or custom dir.
 */
export function resolveWritableFilePath(filename: string): {
  targetPath: string;
  mode: Exclude<RuntimeStorageMode, 'read-only'>;
} | null {
  const dirInfo = resolveRuntimeDataDir();
  if (!dirInfo.writable || dirInfo.mode === 'read-only') {
    return null;
  }

  const targetPath = path.join(dirInfo.dir, filename);
  if (!fs.existsSync(targetPath)) {
    const bundledSeed = path.join(BUNDLED_DATA_DIR, filename);
    if (dirInfo.dir !== BUNDLED_DATA_DIR && fs.existsSync(bundledSeed)) {
      try {
        fs.copyFileSync(bundledSeed, targetPath);
      } catch {
        // Proceed cleanly even if seed copy isn't available
      }
    }
  }

  return { targetPath, mode: dirInfo.mode };
}

export function readRuntimeJsonFile<T>(filename: string, fallback: T): T {
  try {
    const readablePath = resolveReadableFilePath(filename);
    if (!readablePath) return fallback;
    const raw = fs.readFileSync(readablePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeRuntimeJsonFile(
  filename: string,
  data: unknown
): {
  ok: boolean;
  mode: RuntimeStorageMode;
  path?: string;
  error?: string;
} {
  try {
    const resolved = resolveWritableFilePath(filename);
    if (!resolved) {
      return {
        ok: false,
        mode: 'read-only',
        error: 'No writable filesystem directory available (neither data/ nor /tmp).',
      };
    }
    atomicWriteJsonFile(resolved.targetPath, data);
    return {
      ok: true,
      mode: resolved.mode,
      path: resolved.targetPath,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'read-only',
      error: (err as Error).message,
    };
  }
}

export function getStorageHealthInfo(cloudError?: string): StorageHealthInfo {
  const neonConfigured = isNeonPostgresConfigured();
  const cloudConfigured = isCloudSheetsConfigured();
  const dirInfo = resolveRuntimeDataDir();

  let storageMode: StorageHealthInfo['storageMode'] = 'read-only';
  if (neonConfigured && !cloudError) {
    storageMode = 'neon-postgres';
  } else if (cloudConfigured && !cloudError) {
    storageMode = 'cloud-sheets';
  } else if (dirInfo.mode === 'local-disk' || dirInfo.mode === 'custom-dir') {
    storageMode = 'local-disk';
  } else if (dirInfo.mode === 'ephemeral-tmp') {
    storageMode = 'ephemeral-tmp';
  }

  return {
    storageMode,
    localWritable: dirInfo.writable,
    ephemeralFallback: dirInfo.mode === 'ephemeral-tmp',
    neonConfigured,
    cloudConfigured: neonConfigured || cloudConfigured,
    cloudError,
    resolvedDataDir: dirInfo.dir,
  };
}

/**
 * Atomic write-to-temp + renameSync prevents partial/corrupt JSON writes on concurrent mutations.
 */
export function atomicWriteJsonFile(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export function isCloudSheetsConfigured(): boolean {
  return Boolean(process.env.GOOGLE_SERVICE_KEY_BASE64?.trim() && process.env.GOOGLE_SHEET_ID?.trim());
}

/**
 * Decodes Google Service Account credentials whether provided as raw JSON or Base64 (with/without whitespace).
 */
export function decodeServiceAccountCredentials(): {
  client_email: string;
  private_key: string;
  [key: string]: unknown;
} {
  const rawEnv = (process.env.GOOGLE_SERVICE_KEY_BASE64 || '').trim();
  if (!rawEnv) {
    throw new Error('GOOGLE_SERVICE_KEY_BASE64 is empty or missing.');
  }

  let jsonText = rawEnv;
  if (!rawEnv.startsWith('{')) {
    const cleanedB64 = rawEnv.replace(/\s+/g, '');
    jsonText = Buffer.from(cleanedB64, 'base64').toString('utf8').trim();
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error(
      'GOOGLE_SERVICE_KEY_BASE64 is not valid Base64-encoded service account JSON.'
    );
  }

  if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') {
    throw new Error(
      'Decoded Google Service Account JSON is missing client_email or private_key.'
    );
  }

  return {
    ...parsed,
    client_email: parsed.client_email,
    private_key: parsed.private_key.replace(/\\n/g, '\n'),
  };
}

export async function getAuth() {
  const credentials = decodeServiceAccountCredentials();
  return new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
}

const CANONICAL_SHEET1_HEADERS = [
  'Date',
  'ID',
  'Title',
  'Company',
  'Score',
  'Reasons',
  'Gap',
  'URL',
  'DM',
  'ResumeAngle',
  'Status',
];

/**
 * Auto-provisions missing tabs (Sheet1, SeenJobs, Profile) and Sheet1 headers on fresh spreadsheets.
 */
export async function ensureCloudSheetStructure(
  sheets: sheets_v4.Sheets,
  auth: Awaited<ReturnType<typeof getAuth>>,
  spreadsheetId: string
): Promise<void> {
  if (bootstrappedSheets.has(spreadsheetId)) return;

  const existingPromise = bootstrapInFlight.get(spreadsheetId);
  if (existingPromise) {
    await existingPromise;
    return;
  }

  const runBootstrap = (async () => {
    const meta = await sheets.spreadsheets.get({
      auth,
      spreadsheetId,
      fields: 'sheets.properties.title',
    });

    const existingTitles = new Set(
      (meta.data.sheets || [])
        .map((s) => s.properties?.title)
        .filter((t): t is string => Boolean(t))
    );

    const requiredTabs = ['Sheet1', 'SeenJobs', 'Profile'];
    const missingTabs = requiredTabs.filter((t) => !existingTitles.has(t));

    if (missingTabs.length > 0) {
      await sheets.spreadsheets.batchUpdate({
        auth,
        spreadsheetId,
        requestBody: {
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        },
      });
    }

    const headerRes = await sheets.spreadsheets.values.get({
      auth,
      spreadsheetId,
      range: 'Sheet1!A1:K1',
    });
    const firstRow = headerRes.data.values?.[0] || [];
    if (firstRow.length === 0 || String(firstRow[1] || '').trim() !== 'ID') {
      await sheets.spreadsheets.values.update({
        auth,
        spreadsheetId,
        range: 'Sheet1!A1:K1',
        valueInputOption: 'RAW',
        requestBody: { values: [CANONICAL_SHEET1_HEADERS] },
      });
    }

    bootstrappedSheets.add(spreadsheetId);
  })();

  bootstrapInFlight.set(spreadsheetId, runBootstrap);
  try {
    await runBootstrap;
  } finally {
    bootstrapInFlight.delete(spreadsheetId);
  }
}

/**
 * Defends spreadsheet exports and Google Sheets cells against CSV/Formula injection (=, +, -, @, \t, \r).
 */
export function sanitizeSheetCell(val: unknown, maxLen = 2000): string {
  const raw = String(val ?? '').slice(0, maxLen);
  const str = raw.trim();
  if (/^[=+\-@\t\r]/.test(raw) || /^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Normalizes plain-text fields for local JSON persistence without prepending spreadsheet formula ticks.
 */
export function sanitizePlainField(val: unknown, maxLen = 2000): string {
  return String(val ?? '').slice(0, maxLen).trim();
}

export async function appendCloudSheetRecord(record: StoredJobRecord): Promise<void> {
  if (!isCloudSheetsConfigured()) return;
  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

  await sheets.spreadsheets.values.append({
    auth,
    spreadsheetId,
    range: 'Sheet1!A:K',
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [
        [
          sanitizeSheetCell(record.date || new Date().toISOString().split('T')[0], 20),
          sanitizeSheetCell(record.id, 120),
          sanitizeSheetCell(record.title, 200),
          sanitizeSheetCell(record.company, 160),
          Math.max(0, Math.min(100, Math.round(Number(record.score) || 0))),
          sanitizeSheetCell(record.reasons, 1000),
          sanitizeSheetCell(record.gap, 500),
          sanitizeSheetCell(record.url, 500),
          sanitizeSheetCell(record.dm, 1500),
          sanitizeSheetCell(record.resumeAngle, 500),
          sanitizeSheetCell(record.status, 40),
        ],
      ],
    },
  });
}

export async function updateCloudSheetRowStatus(rowId: number, status: string): Promise<void> {
  await updateCloudSheetRowFields({ rowId }, { status });
}

export interface JobFieldPatch {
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
}

export async function updateCloudSheetRowFields(
  target: { id?: string; rowId?: number },
  patch: JobFieldPatch
): Promise<boolean> {
  if (!isCloudSheetsConfigured()) return false;
  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

  let targetRow: number | undefined;
  if (target.id) {
    const idColRes = await sheets.spreadsheets.values.get({
      auth,
      spreadsheetId,
      range: 'Sheet1!B:B',
    });
    const colValues = idColRes.data.values || [];
    const foundIdx = colValues.findIndex((r, idx) => idx >= 1 && String(r[0] || '').trim() === target.id);
    if (foundIdx < 1) {
      // Strict ID safety: never fall back to potentially shifted rowId when target.id was supplied
      return false;
    }
    targetRow = foundIdx + 1;
  } else {
    targetRow = target.rowId;
  }

  if (!targetRow || !Number.isInteger(targetRow) || targetRow < 2) {
    return false;
  }

  const data: Array<{ range: string; values: (string | number)[][] }> = [];
  if (patch.score !== undefined) {
    data.push({
      range: `Sheet1!E${targetRow}`,
      values: [[Math.max(0, Math.min(100, Math.round(Number(patch.score) || 0)))]],
    });
  }
  if (patch.reasons !== undefined) {
    data.push({ range: `Sheet1!F${targetRow}`, values: [[sanitizeSheetCell(patch.reasons, 1000)]] });
  }
  if (patch.gap !== undefined) {
    data.push({ range: `Sheet1!G${targetRow}`, values: [[sanitizeSheetCell(patch.gap, 500)]] });
  }
  if (patch.dm !== undefined) {
    data.push({ range: `Sheet1!I${targetRow}`, values: [[sanitizeSheetCell(patch.dm, 1500)]] });
  }
  if (patch.resumeAngle !== undefined) {
    data.push({
      range: `Sheet1!J${targetRow}`,
      values: [[sanitizeSheetCell(patch.resumeAngle, 500)]],
    });
  }
  if (patch.status !== undefined) {
    data.push({ range: `Sheet1!K${targetRow}`, values: [[sanitizeSheetCell(patch.status, 40)]] });
  }

  if (data.length === 0) return false;

  await sheets.spreadsheets.values.batchUpdate({
    auth,
    spreadsheetId,
    requestBody: {
      valueInputOption: 'USER_ENTERED',
      data,
    },
  });
  return true;
}

/**
 * Atomic single-call batch status update on Google Sheets v4 for bulk toolbar actions.
 */
export async function batchUpdateCloudSheetRows(
  targets: Array<{ id?: string; rowId?: number }>,
  status: string
): Promise<number> {
  if (!isCloudSheetsConfigured() || targets.length === 0) return 0;
  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

  const idToRow = new Map<string, number>();
  if (targets.some((t) => Boolean(t.id))) {
    const idColRes = await sheets.spreadsheets.values.get({
      auth,
      spreadsheetId,
      range: 'Sheet1!B:B',
    });
    const colValues = idColRes.data.values || [];
    colValues.forEach((r, idx) => {
      const key = String(r[0] || '').trim();
      if (idx >= 1 && key) idToRow.set(key, idx + 1);
    });
  }

  const safeStatus = sanitizeSheetCell(status, 40);
  const data: Array<{ range: string; values: string[][] }> = [];
  const seenRows = new Set<number>();

  for (const t of targets) {
    // Strict ID matching: only fall back to rowId when no ID was supplied
    const resolved = t.id ? idToRow.get(t.id) : t.rowId;
    if (resolved && Number.isInteger(resolved) && resolved >= 2 && !seenRows.has(resolved)) {
      seenRows.add(resolved);
      data.push({ range: `Sheet1!K${resolved}`, values: [[safeStatus]] });
    }
  }

  if (data.length === 0) return 0;

  await sheets.spreadsheets.values.batchUpdate({
    auth,
    spreadsheetId,
    requestBody: {
      valueInputOption: 'USER_ENTERED',
      data,
    },
  });

  return data.length;
}

/**
 * Reads the persisted candidate profile JSON from the Google Sheets 'Profile' tab (`Profile!A1:B1`).
 */
export async function readCloudProfileJson(): Promise<{ json: string; updatedAt?: string } | null> {
  if (!isCloudSheetsConfigured()) return null;
  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

  const res = await sheets.spreadsheets.values.get({
    auth,
    spreadsheetId,
    range: 'Profile!A1:B1',
  });
  const row = res.data.values?.[0];
  if (!row || typeof row[0] !== 'string' || !row[0].trim().startsWith('{')) {
    return null;
  }
  return {
    json: row[0],
    updatedAt: typeof row[1] === 'string' ? row[1] : undefined,
  };
}

/**
 * Persists candidate profile JSON cleanly to Google Sheets (`Profile!A1:B1`) with RAW encoding.
 */
export async function writeCloudProfileJson(jsonStr: string): Promise<boolean> {
  if (!isCloudSheetsConfigured()) return false;
  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

  await sheets.spreadsheets.values.update({
    auth,
    spreadsheetId,
    range: 'Profile!A1:B1',
    valueInputOption: 'RAW',
    requestBody: {
      values: [[jsonStr, new Date().toISOString()]],
    },
  });
  return true;
}

/**
 * Fetches evaluated/rejected SeenJobs IDs from Google Sheets `SeenJobs!A:A`.
 */
export async function getCloudSeenJobIds(): Promise<Set<string>> {
  if (!isCloudSheetsConfigured()) return new Set();
  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

  const res = await sheets.spreadsheets.values.get({
    auth,
    spreadsheetId,
    range: 'SeenJobs!A:A',
  });
  const ids = new Set<string>();
  for (const row of res.data.values || []) {
    const val = String(row[0] || '').trim();
    if (val && val !== 'ID') ids.add(val);
  }
  return ids;
}

export async function appendCloudSeenJobIds(ids: string[]): Promise<void> {
  if (!isCloudSheetsConfigured() || ids.length === 0) return;
  const existing = await getCloudSeenJobIds();
  const toAdd = Array.from(new Set(ids.map((i) => i.trim()).filter(Boolean))).filter(
    (id) => !existing.has(id)
  );
  if (toAdd.length === 0) return;

  const auth = await getAuth();
  const sheets = google.sheets('v4');
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  await sheets.spreadsheets.values.append({
    auth,
    spreadsheetId,
    range: 'SeenJobs!A:A',
    valueInputOption: 'RAW',
    requestBody: {
      values: toAdd.map((id) => [id]),
    },
  });
}

export function readLocalSeenJobIds(): Set<string> {
  const arr = readRuntimeJsonFile<string[]>('seen-jobs.json', []);
  return new Set(Array.isArray(arr) ? arr.map(String) : []);
}

export function appendLocalSeenJobIds(ids: string[]): boolean {
  if (ids.length === 0) return true;
  const existing = readLocalSeenJobIds();
  for (const id of ids) {
    if (id) existing.add(id);
  }
  const bounded = Array.from(existing).slice(-5000);
  return writeRuntimeJsonFile('seen-jobs.json', bounded).ok;
}

function resolveDateString(record: StoredJobRecord): string {
  if (record.date && /^\d{4}-\d{2}-\d{2}$/.test(record.date)) {
    return record.date;
  }
  const days = typeof record.daysAgo === 'number' ? record.daysAgo : 0;
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().split('T')[0];
}

export function readLocalJobRecords(): StoredJobRecord[] {
  try {
    const raw = readRuntimeJsonFile<StoredJobRecord[]>('jobs-store.json', []);
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => ({
      ...item,
      date: resolveDateString(item),
      canonicalKey:
        item.canonicalKey || buildCanonicalJobKey(item.company, item.title, item.location),
      evaluationStatus: item.evaluationStatus || 'LLM_SCORED',
      needsLlmRetry: Boolean(item.needsLlmRetry),
      sourcesSeen: Array.isArray(item.sourcesSeen)
        ? item.sourcesSeen
        : [{ source: item.id || 'scout', url: item.url || '' }],
    }));
  } catch {
    return [];
  }
}

export function readLocalJobRows(): string[][] {
  try {
    const raw = readLocalJobRecords();
    if (raw.length === 0) return [];
    const dataRows = raw.map((item) => [
      resolveDateString(item),
      String(item.id || ''),
      String(item.title || ''),
      String(item.company || ''),
      String(item.score ?? 0),
      String(item.reasons || ''),
      String(item.gap || ''),
      String(item.url || ''),
      String(item.dm || ''),
      String(item.resumeAngle || ''),
      String(item.status || 'NEW'),
    ]);
    return [CANONICAL_SHEET1_HEADERS, ...dataRows];
  } catch (e) {
    console.error('[LocalStore] Failed reading jobs-store.json:', e);
    return [];
  }
}

export function updateLocalJobRow(
  target: number | { id?: string; canonicalKey?: string; rowId?: number },
  patch: JobFieldPatch
): boolean {
  try {
    const raw = readRuntimeJsonFile<StoredJobRecord[]>('jobs-store.json', []);
    if (!Array.isArray(raw) || raw.length === 0) return false;

    const targetId = typeof target === 'object' ? target.id : undefined;
    const targetCanonicalKey = typeof target === 'object' ? target.canonicalKey : undefined;
    const targetRowId = typeof target === 'number' ? target : target.rowId;

    let idx =
      targetId || targetCanonicalKey
        ? raw.findIndex(
            (item) =>
              (targetId && (item.id === targetId || item.canonicalKey === targetId)) ||
              (targetCanonicalKey &&
                (item.canonicalKey === targetCanonicalKey || item.id === targetCanonicalKey))
          )
        : -1;
    if (idx < 0 && !targetId && !targetCanonicalKey && typeof targetRowId === 'number') {
      idx = targetRowId - 2;
    }

    if (idx < 0 || idx >= raw.length) return false;
    if (patch.status !== undefined) {
      raw[idx].status = sanitizePlainField(patch.status, 40);
      if (raw[idx].status === 'APPLIED' && !raw[idx].appliedAt) {
        raw[idx].appliedAt = new Date().toISOString();
      }
    }
    if (patch.dm !== undefined) raw[idx].dm = sanitizePlainField(patch.dm, 1500);
    if (patch.emailDraft !== undefined) {
      raw[idx].emailDraft = sanitizePlainField(patch.emailDraft, 2000);
    }
    if (patch.resumeAngle !== undefined) {
      raw[idx].resumeAngle = sanitizePlainField(patch.resumeAngle, 500);
    }
    if (patch.gap !== undefined) raw[idx].gap = sanitizePlainField(patch.gap, 500);
    if (patch.score !== undefined) {
      raw[idx].score = Math.max(0, Math.min(100, Math.round(Number(patch.score) || 0)));
    }
    if (patch.reasons !== undefined) raw[idx].reasons = sanitizePlainField(patch.reasons, 1000);
    if (patch.evaluationStatus !== undefined) {
      raw[idx].evaluationStatus = sanitizePlainField(patch.evaluationStatus, 40);
    }
    if (patch.needsLlmRetry !== undefined) {
      raw[idx].needsLlmRetry = Boolean(patch.needsLlmRetry);
    }
    if (patch.markFollowUpSent) {
      raw[idx].lastFollowUpAt = new Date().toISOString();
      raw[idx].followUpCount = (Number(raw[idx].followUpCount) || 0) + 1;
    }
    if (patch.lastReplySummary !== undefined) {
      raw[idx].lastReplySummary = sanitizePlainField(patch.lastReplySummary, 500);
    }
    if (patch.lastReplyClassification !== undefined) {
      raw[idx].lastReplyClassification = sanitizePlainField(patch.lastReplyClassification, 60);
    }
    if (patch.location !== undefined) {
      raw[idx].location = sanitizePlainField(patch.location, 160);
    }
    if (patch.salary !== undefined) {
      raw[idx].salary = sanitizePlainField(patch.salary, 120);
    }
    if (patch.descriptionSnippet !== undefined) {
      raw[idx].descriptionSnippet = sanitizePlainField(patch.descriptionSnippet, 4000);
    }
    if (patch.jdClauses !== undefined) {
      raw[idx].jdClauses = patch.jdClauses;
    }
    if (patch.subscores !== undefined) {
      raw[idx].subscores = patch.subscores;
    }
    return writeRuntimeJsonFile('jobs-store.json', raw).ok;
  } catch (e) {
    console.error('[LocalStore] Failed updating row:', e);
    return false;
  }
}

export function batchUpdateLocalJobRows(
  targets: Array<{ id?: string; canonicalKey?: string; rowId?: number }>,
  status: string
): number {
  try {
    const raw = readRuntimeJsonFile<StoredJobRecord[]>('jobs-store.json', []);
    if (!Array.isArray(raw) || raw.length === 0 || targets.length === 0) return 0;
    let updatedCount = 0;
    const cleanStatus = sanitizePlainField(status, 40);

    for (const target of targets) {
      let idx =
        target.id || target.canonicalKey
          ? raw.findIndex(
              (item) =>
                (target.id && (item.id === target.id || item.canonicalKey === target.id)) ||
                (target.canonicalKey &&
                  (item.canonicalKey === target.canonicalKey || item.id === target.canonicalKey))
            )
          : -1;
      if (idx < 0 && !target.id && !target.canonicalKey && typeof target.rowId === 'number') {
        idx = target.rowId - 2;
      }
      if (idx >= 0 && idx < raw.length) {
        raw[idx].status = cleanStatus;
        if (cleanStatus === 'APPLIED' && !raw[idx].appliedAt) {
          raw[idx].appliedAt = new Date().toISOString();
        }
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) {
      const writeRes = writeRuntimeJsonFile('jobs-store.json', raw);
      if (!writeRes.ok) return 0;
    }
    return updatedCount;
  } catch (e) {
    console.error('[LocalStore] Failed batch updating rows:', e);
    return 0;
  }
}

export function appendLocalJobRecordDetailed(record: StoredJobRecord): {
  ok: boolean;
  mode: RuntimeStorageMode;
  error?: string;
} {
  try {
    const existing = readRuntimeJsonFile<StoredJobRecord[]>('jobs-store.json', []);
    const incomingCanonical =
      record.canonicalKey || buildCanonicalJobKey(record.company, record.title, record.location);
    const existingIdx = existing.findIndex(
      (item) =>
        (item.id && item.id === record.id) ||
        (item.canonicalKey || buildCanonicalJobKey(item.company, item.title, item.location)) ===
          incomingCanonical
    );

    const incomingSources = Array.isArray(record.sourcesSeen)
      ? record.sourcesSeen
      : [{ source: record.id || 'scout', url: record.url || '' }];

    if (existingIdx >= 0) {
      const prev = existing[existingIdx];
      const prevSources = Array.isArray(prev.sourcesSeen)
        ? prev.sourcesSeen
        : [{ source: prev.id || 'scout', url: prev.url || '' }];
      const mergedMap = new Map<string, { source: string; url: string; id?: string; seenAt?: string }>();
      for (const s of [...prevSources, ...incomingSources]) {
        if (s && s.source) mergedMap.set(s.source, s);
      }

      const preferIncomingUrl =
        getSourceUrlPriority(record.url || record.id) >= getSourceUrlPriority(prev.url || prev.id);

      existing[existingIdx] = {
        ...prev,
        ...record,
        id: preferIncomingUrl ? record.id || prev.id : prev.id || record.id,
        canonicalKey: incomingCanonical,
        title: sanitizePlainField(record.title || prev.title, 200),
        company: sanitizePlainField(record.company || prev.company, 160),
        score: Math.max(Number(prev.score) || 0, Number(record.score) || 0),
        reasons: sanitizePlainField(record.reasons || prev.reasons, 1000),
        gap: sanitizePlainField(record.gap || prev.gap, 500),
        url: sanitizePlainField(preferIncomingUrl ? record.url || prev.url : prev.url || record.url, 500),
        dm: sanitizePlainField(record.dm || prev.dm, 1500),
        emailDraft: sanitizePlainField(record.emailDraft || prev.emailDraft || '', 2000),
        resumeAngle: sanitizePlainField(record.resumeAngle || prev.resumeAngle, 500),
        status: sanitizePlainField(
          prev.status && prev.status !== 'NEW' ? prev.status : record.status || 'NEW',
          40
        ),
        evaluationStatus: record.evaluationStatus || prev.evaluationStatus || 'LLM_SCORED',
        needsLlmRetry:
          record.needsLlmRetry !== undefined ? Boolean(record.needsLlmRetry) : Boolean(prev.needsLlmRetry),
        sourcesSeen: Array.from(mergedMap.values()),
        descriptionSnippet: record.descriptionSnippet || prev.descriptionSnippet,
        subscores: record.subscores || prev.subscores,
        jdClauses: record.jdClauses || prev.jdClauses,
        date: prev.date || record.date || new Date().toISOString().split('T')[0],
      };
    } else {
      existing.unshift({
        ...record,
        canonicalKey: incomingCanonical,
        title: sanitizePlainField(record.title, 200),
        company: sanitizePlainField(record.company, 160),
        reasons: sanitizePlainField(record.reasons, 1000),
        gap: sanitizePlainField(record.gap, 500),
        url: sanitizePlainField(record.url, 500),
        dm: sanitizePlainField(record.dm, 1500),
        emailDraft: sanitizePlainField(record.emailDraft || '', 2000),
        resumeAngle: sanitizePlainField(record.resumeAngle, 500),
        status: sanitizePlainField(record.status || 'NEW', 40),
        evaluationStatus: record.evaluationStatus || 'LLM_SCORED',
        needsLlmRetry: Boolean(record.needsLlmRetry),
        sourcesSeen: incomingSources,
        date: record.date || new Date().toISOString().split('T')[0],
        daysAgo: 0,
      });
    }

    const res = writeRuntimeJsonFile('jobs-store.json', existing);
    return { ok: res.ok, mode: res.mode, error: res.error };
  } catch (e) {
    return {
      ok: false,
      mode: 'read-only',
      error: (e as Error).message,
    };
  }
}

export function appendLocalJobRecord(record: StoredJobRecord): boolean {
  return appendLocalJobRecordDetailed(record).ok;
}

export async function getAllSheetRows(): Promise<{
  rows: string[][];
  mode: 'neon-postgres' | 'cloud-sheets' | 'local-store';
  cloudError?: string;
  richRecords?: StoredJobRecord[];
}> {
  let cloudError: string | undefined;

  if (isNeonPostgresConfigured()) {
    try {
      const neonJobs = await getNeonPipelineJobs({ includeRetryPending: true });
      if (Array.isArray(neonJobs) && neonJobs.length > 0) {
        const richRecords: StoredJobRecord[] = neonJobs.map((j) => ({
          date: j.date,
          id: j.id,
          canonicalKey: j.canonicalKey,
          title: j.title,
          company: j.company,
          location: j.location,
          salary: j.salary,
          score: j.score,
          reasons: j.reasons,
          gap: j.gap,
          url: j.url,
          dm: j.dm,
          emailDraft: j.emailDraft,
          resumeAngle: j.resumeAngle,
          status: j.status,
          evaluationStatus: j.evaluationStatus,
          needsLlmRetry: j.needsLlmRetry,
          sourcesSeen: j.sourcesSeen,
          appliedAt: j.appliedAt,
          lastFollowUpAt: j.lastFollowUpAt,
          followUpCount: j.followUpCount,
          lastReplySummary: j.lastReplySummary,
          lastReplyClassification: j.lastReplyClassification,
          descriptionSnippet: j.descriptionSnippet,
          subscores: j.subscores,
          jdClauses: j.jdClauses,
        }));
        const dataRows = richRecords.map((item) => [
          item.date || new Date().toISOString().split('T')[0],
          String(item.id || ''),
          String(item.title || ''),
          String(item.company || ''),
          String(item.score ?? 0),
          String(item.reasons || ''),
          String(item.gap || ''),
          String(item.url || ''),
          String(item.dm || ''),
          String(item.resumeAngle || ''),
          String(item.status || 'NEW'),
        ]);
        return {
          rows: [CANONICAL_SHEET1_HEADERS, ...dataRows],
          mode: 'neon-postgres',
          richRecords,
        };
      }
      // If Neon DB is freshly created with 0 rows, try Cloud Sheets migration FIRST before local seed
      if (Array.isArray(neonJobs)) {
        if (isCloudSheetsConfigured()) {
          const migrated = await migrateCloudSheetsToNeon().catch(() => null);
          if (migrated && migrated.imported > 0) {
            const refreshed = await getNeonPipelineJobs({ includeRetryPending: true });
            if (Array.isArray(refreshed) && refreshed.length > 0) {
              const richRecords: StoredJobRecord[] = refreshed.map((j) => ({
                date: j.date,
                id: j.id,
                canonicalKey: j.canonicalKey,
                title: j.title,
                company: j.company,
                location: j.location,
                salary: j.salary,
                score: j.score,
                reasons: j.reasons,
                gap: j.gap,
                url: j.url,
                dm: j.dm,
                emailDraft: j.emailDraft,
                resumeAngle: j.resumeAngle,
                status: j.status,
                evaluationStatus: j.evaluationStatus,
                needsLlmRetry: j.needsLlmRetry,
                sourcesSeen: j.sourcesSeen,
                appliedAt: j.appliedAt,
                lastFollowUpAt: j.lastFollowUpAt,
                followUpCount: j.followUpCount,
                lastReplySummary: j.lastReplySummary,
                lastReplyClassification: j.lastReplyClassification,
                descriptionSnippet: j.descriptionSnippet,
                subscores: j.subscores,
                jdClauses: j.jdClauses,
              }));
              const dataRows = richRecords.map((item) => [
                item.date || new Date().toISOString().split('T')[0],
                String(item.id || ''),
                String(item.title || ''),
                String(item.company || ''),
                String(item.score ?? 0),
                String(item.reasons || ''),
                String(item.gap || ''),
                String(item.url || ''),
                String(item.dm || ''),
                String(item.resumeAngle || ''),
                String(item.status || 'NEW'),
              ]);
              return {
                rows: [CANONICAL_SHEET1_HEADERS, ...dataRows],
                mode: 'neon-postgres',
                richRecords,
              };
            }
          }
        }

        const localSeed = readLocalJobRecords();
        if (localSeed.length > 0) {
          const seedSlice = localSeed.slice(0, 50);
          for (let i = 0; i < seedSlice.length; i += 10) {
            await Promise.all(
              seedSlice.slice(i, i + 10).map((rec) =>
                upsertNeonCanonicalJob({
                  id: rec.id,
                  canonicalKey:
                    rec.canonicalKey || buildCanonicalJobKey(rec.company, rec.title, rec.location),
                  date: rec.date,
                  title: rec.title,
                  company: rec.company,
                  location: rec.location || 'Hyderabad',
                  salary: rec.salary || '',
                  url: rec.url,
                  source: rec.id,
                  sourcesSeen: rec.sourcesSeen,
                  score: rec.score,
                  evaluationStatus: rec.evaluationStatus || 'LLM_SCORED',
                  needsLlmRetry: Boolean(rec.needsLlmRetry),
                  pipelineStage: rec.status || 'NEW',
                  reasons: rec.reasons,
                  gap: rec.gap,
                  dmDraft: rec.dm,
                  emailDraft: rec.emailDraft || '',
                  resumeAngle: rec.resumeAngle,
                })
              )
            );
          }
          const seededRows = readLocalJobRows();
          return {
            rows: seededRows.length > 0 ? seededRows : [CANONICAL_SHEET1_HEADERS],
            mode: 'neon-postgres',
            richRecords: localSeed,
          };
        }
        return { rows: [CANONICAL_SHEET1_HEADERS], mode: 'neon-postgres', richRecords: [] };
      }
    } catch (e) {
      cloudError = (e as Error).message;
      console.warn('[Neon] Postgres fetch failed, falling back:', cloudError);
    }
  }

  if (isCloudSheetsConfigured()) {
    try {
      const auth = await getAuth();
      const sheets = google.sheets('v4');
      const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
      await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

      const response = await sheets.spreadsheets.values.get({
        auth,
        spreadsheetId,
        range: 'Sheet1!A:K',
      });
      const rows = response.data.values || [];
      if (rows.length > 0) {
        return { rows, mode: 'cloud-sheets' };
      }
      return { rows: [CANONICAL_SHEET1_HEADERS], mode: 'cloud-sheets' };
    } catch (e) {
      cloudError = (e as Error).message;
      console.warn('[Sheets] Cloud fetch failed, falling back to runtime store:', cloudError);
    }
  }
  const richRecords = readLocalJobRecords();
  return { rows: readLocalJobRows(), mode: 'local-store', cloudError, richRecords };
}

export async function getPublicStats() {
  try {
    const { rows, mode, cloudError, richRecords } = await getAllSheetRows();
    const dataRows = rows.slice(1).filter((r) => r[0] || r[1] || r[2]);

    const nowMs = Date.now();
    const weekAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;

    let scoutedWeek = 0;
    let totalScore = 0;
    let scoreCount = 0;
    let applied = 0;
    let replied = 0;
    let highConvictionCount = 0;
    let offersAndInterviews = 0;

    for (const row of dataRows) {
      const ts = parseIsoDateTimestamp(row[0]);
      const score = parseInt(row[4] || '0', 10);
      const status = String(row[10] || 'NEW').trim().toUpperCase();

      if (Number.isFinite(ts) && ts >= weekAgoMs) scoutedWeek++;
      if (score > 0) {
        totalScore += score;
        scoreCount++;
      }
      if (score >= 90) highConvictionCount++;
      if (['APPLIED', 'REPLIED', 'INTERVIEW', 'OFFER'].includes(status)) applied++;
      if (['REPLIED', 'INTERVIEW', 'OFFER'].includes(status)) replied++;
      if (['INTERVIEW', 'OFFER'].includes(status)) offersAndInterviews++;
    }

    // Filter public recent_matches to deduplicated, high-signal (>=75), non-rejected, non-senior roles
    const seenPublicKeys = new Set<string>();
    const seniorNoiseRegex = /\b(senior|sr\.?|director|vp|vice president|principal|staff|head of|chief)\b/i;
    const sortedRecent = [...dataRows]
      .sort((a, b) => {
        const tA = parseIsoDateTimestamp(a[0]) || 0;
        const tB = parseIsoDateTimestamp(b[0]) || 0;
        if (tB !== tA) return tB - tA;
        return parseInt(b[4] || '0', 10) - parseInt(a[4] || '0', 10);
      })
      .filter((r) => {
        const score = parseInt(r[4] || '0', 10);
        const status = String(r[10] || 'NEW').toUpperCase();
        const title = String(r[2] || '').trim();
        const company = String(r[3] || '').trim();
        if (score < 75) return false;
        if (['REJECTED', 'ARCHIVED', 'EXPIRED'].includes(status)) return false;
        if (seniorNoiseRegex.test(title)) return false;
        const dedupKey = buildCanonicalJobKey(company, title);
        if (seenPublicKeys.has(dedupKey)) return false;
        seenPublicKeys.add(dedupKey);
        return true;
      })
      .slice(0, 5);

    const storageHealth = getStorageHealthInfo(cloudError);
    const richById = new Map((richRecords || []).map((r) => [r.id, r]));

    return {
      jobs_scouted_this_week: scoutedWeek,
      total_tracked: dataRows.length,
      high_conviction_count: highConvictionCount,
      avg_match_score: scoreCount > 0 ? Math.round(totalScore / scoreCount) : 0,
      applications_sent: applied,
      interviews_and_offers: offersAndInterviews,
      response_rate: applied > 0 ? `${Math.round((replied / applied) * 100)}%` : '0%',
      storage_mode: mode,
      persistence_mode: storageHealth.storageMode,
      cloud_error: cloudError,
      recent_matches: sortedRecent.map((r) => {
        const rich = richById.get(r[1]);
        return {
          date: r[0],
          id: r[1],
          title: r[2],
          company: r[3],
          score: parseInt(r[4] || '0', 10),
          reasons: r[5],
          gap: r[6],
          url: r[7],
          dm: r[8],
          resumeAngle: r[9],
          status: r[10] || 'NEW',
          sourcesSeen: rich?.sourcesSeen,
          evaluationStatus: rich?.evaluationStatus,
        };
      }),
    };
  } catch (e) {
    console.error('Failed to get public stats:', e);
    return {
      jobs_scouted_this_week: 0,
      total_tracked: 0,
      high_conviction_count: 0,
      avg_match_score: 0,
      applications_sent: 0,
      interviews_and_offers: 0,
      response_rate: '0%',
      storage_mode: 'local-store' as const,
      persistence_mode: 'read-only' as const,
      recent_matches: [],
    };
  }
}

export interface SheetsToNeonMigrationResult {
  ok: boolean;
  totalSheetRows: number;
  imported: number;
  skipped: number;
  totalInNeon: number;
  error?: string;
}

const VALID_IMPORT_STAGES = new Set([
  'NEW',
  'SHORTLISTED',
  'APPLIED',
  'REPLIED',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
]);

function stripSheetLeadingEscape(val: unknown): string {
  const s = String(val ?? '').trim();
  return s.startsWith("'") && /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

function normalizeHistoryDate(raw: unknown): string {
  const cleaned = stripSheetLeadingEscape(raw);
  if (!cleaned) return new Date().toISOString().split('T')[0];
  if (/^\d{4}-\d{2}-\d{2}/.test(cleaned)) {
    return cleaned.slice(0, 10);
  }
  const parsed = new Date(cleaned);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2020 && parsed.getFullYear() <= 2035) {
    return parsed.toISOString().split('T')[0];
  }
  return new Date().toISOString().split('T')[0];
}

function normalizeHistoryStage(raw: unknown): string {
  const upper = stripSheetLeadingEscape(raw).toUpperCase().replace(/\s+/g, '_');
  if (VALID_IMPORT_STAGES.has(upper)) return upper;
  if (upper.includes('INTERVIEW')) return 'INTERVIEW';
  if (upper.includes('OFFER')) return 'OFFER';
  if (upper.includes('REPL')) return 'REPLIED';
  if (upper.includes('APPL')) return 'APPLIED';
  if (upper.includes('SHORT')) return 'SHORTLISTED';
  if (upper.includes('REJECT') || upper.includes('ARCHIV') || upper.includes('DISMISS')) return 'REJECTED';
  return 'NEW';
}

export interface HistoryImportRecord {
  date?: string;
  id?: string;
  title: string;
  company?: string;
  score?: number;
  reasons?: string;
  gap?: string;
  url?: string;
  dm?: string;
  resumeAngle?: string;
  status?: string;
  location?: string;
  salary?: string;
}

function parseRfc4180Csv(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) {
    rows.push(row);
  }
  return rows;
}

/**
 * Parses an exported Google Sheets CSV or KaisifOS tracker CSV into normalized job history records.
 */
export function parseHistoryCsvRows(csvText: string): HistoryImportRecord[] {
  const matrix = parseRfc4180Csv(csvText);
  if (matrix.length < 2) return [];

  const headerNorm = matrix[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const colIndex = (candidates: string[], fallbackIdx?: number): number => {
    for (const c of candidates) {
      const idx = headerNorm.indexOf(c);
      if (idx !== -1) return idx;
    }
    return fallbackIdx !== undefined && fallbackIdx < headerNorm.length ? fallbackIdx : -1;
  };

  const iDate = colIndex(['date', 'discovered_date', 'created_at', 'added_date'], 0);
  const iId = colIndex(['job_id', 'id', 'primary_id'], 1);
  const iTitle = colIndex(['title', 'job_title', 'role', 'position'], 2);
  const iCompany = colIndex(['company', 'company_name', 'organization', 'employer'], 3);
  const iScore = colIndex(['score', 'match_score', 'fit_score'], 4);
  const iReasons = colIndex(['reasons', 'match_reasons', 'notes', 'summary'], 5);
  const iGap = colIndex(['gap', 'gaps', 'missing_skills'], 6);
  const iUrl = colIndex(['url', 'apply_url', 'link', 'job_url'], 7);
  const iDm = colIndex(['dm', 'dm_draft', 'outreach', 'message'], 8);
  const iAngle = colIndex(['resume_angle', 'resumeangle', 'angle', 'pitch'], 9);
  const iStatus = colIndex(['status', 'stage', 'pipeline_stage'], 10);
  const iLocation = colIndex(['location', 'city']);
  const iSalary = colIndex(['salary', 'comp', 'compensation']);

  const records: HistoryImportRecord[] = [];
  for (const r of matrix.slice(1).slice(0, 1000)) {
    const title = iTitle >= 0 ? stripSheetLeadingEscape(r[iTitle]) : '';
    if (!title) continue;
    records.push({
      date: iDate >= 0 ? stripSheetLeadingEscape(r[iDate]) : undefined,
      id: iId >= 0 ? stripSheetLeadingEscape(r[iId]) : undefined,
      title,
      company: iCompany >= 0 ? stripSheetLeadingEscape(r[iCompany]) : 'Unknown',
      score: iScore >= 0 ? Number(stripSheetLeadingEscape(r[iScore])) || 0 : 0,
      reasons: iReasons >= 0 ? stripSheetLeadingEscape(r[iReasons]) : '',
      gap: iGap >= 0 ? stripSheetLeadingEscape(r[iGap]) : '',
      url: iUrl >= 0 ? stripSheetLeadingEscape(r[iUrl]) : '',
      dm: iDm >= 0 ? stripSheetLeadingEscape(r[iDm]) : '',
      resumeAngle: iAngle >= 0 ? stripSheetLeadingEscape(r[iAngle]) : '',
      status: iStatus >= 0 ? stripSheetLeadingEscape(r[iStatus]) : 'NEW',
      location: iLocation >= 0 ? stripSheetLeadingEscape(r[iLocation]) : undefined,
      salary: iSalary >= 0 ? stripSheetLeadingEscape(r[iSalary]) : undefined,
    });
  }
  return records;
}

/**
 * Imports historical job search records (from Google Sheets, CSV, or JSON) into Neon Postgres
 * (or local JSON fallback in offline dev), preserving original dates, scores, and pipeline stages.
 */
export async function importJobHistoryRecordsToNeon(
  records: HistoryImportRecord[],
  sourceLabel = 'History Import'
): Promise<{
  ok: boolean;
  totalSheetRows: number;
  imported: number;
  skipped: number;
  totalInNeon: number;
  error?: string;
}> {
  const bounded = (Array.isArray(records) ? records : []).slice(0, 1000);
  if (bounded.length === 0) {
    return {
      ok: false,
      totalSheetRows: 0,
      imported: 0,
      skipped: 0,
      totalInNeon: 0,
      error: 'No valid job rows found to import. Check that your CSV has Title and Company columns.',
    };
  }

  let imported = 0;
  let skipped = 0;
  const neonReady = isNeonPostgresConfigured();

  for (let idx = 0; idx < bounded.length; idx++) {
    const raw = bounded[idx];
    const title = sanitizePlainField(stripSheetLeadingEscape(raw.title), 200);
    if (!title) {
      skipped += 1;
      continue;
    }
    const company = sanitizePlainField(stripSheetLeadingEscape(raw.company), 160) || 'Unknown';
    const dateStr = normalizeHistoryDate(raw.date);
    const id = sanitizePlainField(stripSheetLeadingEscape(raw.id), 120) || `hist_${Date.now()}_${idx + 1}`;
    const score = Math.max(0, Math.min(100, Math.round(Number(raw.score) || 0)));
    const reasons = sanitizePlainField(stripSheetLeadingEscape(raw.reasons), 1000);
    const gap = sanitizePlainField(stripSheetLeadingEscape(raw.gap), 500);
    const url = sanitizeHttpUrl(stripSheetLeadingEscape(raw.url), 500);
    const dm = sanitizePlainField(stripSheetLeadingEscape(raw.dm), 1500);
    const resumeAngle = sanitizePlainField(stripSheetLeadingEscape(raw.resumeAngle), 500);
    const status = normalizeHistoryStage(raw.status);
    const location = sanitizePlainField(stripSheetLeadingEscape(raw.location), 120) || 'Hyderabad / Remote';
    const salary = sanitizePlainField(stripSheetLeadingEscape(raw.salary), 80);

    const canonicalKey = buildCanonicalJobKey(company, title);

    if (neonReady) {
      const res = await upsertNeonCanonicalJob({
        id,
        canonicalKey,
        date: dateStr,
        title,
        company,
        location,
        salary,
        url,
        source: sourceLabel,
        sourcesSeen: [{ source: sourceLabel, url, id }],
        score,
        evaluationStatus: score > 0 ? 'LLM_SCORED' : 'DETERMINISTIC_ONLY',
        needsLlmRetry: false,
        pipelineStage: status,
        reasons,
        gap,
        dmDraft: dm,
        resumeAngle,
      });

      if (res.ok) {
        imported += 1;
      } else {
        skipped += 1;
      }
    } else {
      const ok = appendLocalJobRecord({
        date: dateStr,
        id,
        title,
        company,
        score,
        reasons,
        gap,
        url,
        dm,
        resumeAngle,
        status,
        canonicalKey,
      });
      if (ok) imported += 1;
      else skipped += 1;
    }
  }

  if (neonReady) {
    const totalNeon = await getNeonPipelineJobs({ includeRetryPending: true });
    return {
      ok: true,
      totalSheetRows: bounded.length,
      imported,
      skipped,
      totalInNeon: Array.isArray(totalNeon) ? totalNeon.length : imported,
    };
  }

  // Local dev fallback (when DATABASE_URL is not set)
  const allLocal = readLocalJobRecords();
  return {
    ok: true,
    totalSheetRows: bounded.length,
    imported,
    skipped,
    totalInNeon: allLocal.length,
  };
}

/**
 * Idempotently imports historical job records & application statuses from Google Sheets (`Sheet1!A:K`)
 * into Neon Postgres (`kaisifos_jobs`), deduplicating by canonical key and preserving dates & stages.
 */
export async function migrateCloudSheetsToNeon(): Promise<SheetsToNeonMigrationResult> {
  if (!isNeonPostgresConfigured()) {
    return {
      ok: false,
      totalSheetRows: 0,
      imported: 0,
      skipped: 0,
      totalInNeon: 0,
      error: 'DATABASE_URL (Neon Postgres) is not configured.',
    };
  }
  if (!isCloudSheetsConfigured()) {
    return {
      ok: false,
      totalSheetRows: 0,
      imported: 0,
      skipped: 0,
      totalInNeon: 0,
      error:
        'Google Sheets API credentials are not configured in Vercel. Download your sheet as CSV (File → Download → CSV) and use Upload History CSV instead.',
    };
  }

  try {
    const auth = await getAuth();
    const sheets = google.sheets('v4');
    const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
    await ensureCloudSheetStructure(sheets, auth, spreadsheetId);

    const response = await sheets.spreadsheets.values.get({
      auth,
      spreadsheetId,
      range: 'Sheet1!A:K',
    });

    const rows = (response.data.values || []).slice(1).filter((r) => r && (r[2] || r[1]));
    const records: HistoryImportRecord[] = rows.map((row, idx) => ({
      date: stripSheetLeadingEscape(row[0]),
      id: stripSheetLeadingEscape(row[1]) || `sheet_${idx + 1}`,
      title: stripSheetLeadingEscape(row[2]),
      company: stripSheetLeadingEscape(row[3]) || 'Unknown',
      score: Number(stripSheetLeadingEscape(row[4])) || 0,
      reasons: stripSheetLeadingEscape(row[5]),
      gap: stripSheetLeadingEscape(row[6]),
      url: stripSheetLeadingEscape(row[7]),
      dm: stripSheetLeadingEscape(row[8]),
      resumeAngle: stripSheetLeadingEscape(row[9]),
      status: stripSheetLeadingEscape(row[10]) || 'NEW',
    }));

    return await importJobHistoryRecordsToNeon(records, 'Google Sheets Import');
  } catch (err) {
    return {
      ok: false,
      totalSheetRows: 0,
      imported: 0,
      skipped: 0,
      totalInNeon: 0,
      error: (err as Error).message,
    };
  }
}

