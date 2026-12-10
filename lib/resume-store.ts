import {
  isNeonPostgresConfigured,
  listNeonResumes,
  upsertNeonResume,
  deleteNeonResume,
  type NeonResumeVersion,
} from './neon-db.js';
import { readRuntimeJsonFile, writeRuntimeJsonFile } from './sheets';
import type { ParsedResumeParameters } from './resume-parser';
import type { ResumeIntelligenceReport } from './resume-intelligence';

export interface SavedResumeVersion {
  id: string;
  label: string;
  sourceChannel: string;
  rawText: string;
  parsed: ParsedResumeParameters;
  audit: ResumeIntelligenceReport;
  overallScore: number;
  createdAt: string;
  updatedAt: string;
}

const LOCAL_RESUMES_FILE = 'resumes-store.json';

function normalizeRecord(raw: NeonResumeVersion | SavedResumeVersion): SavedResumeVersion {
  return {
    id: String(raw.id || ''),
    label: String(raw.label || 'Untitled Resume'),
    sourceChannel: String(raw.sourceChannel || 'pdf_upload'),
    rawText: String(raw.rawText || ''),
    parsed: (raw.parsed || {}) as ParsedResumeParameters,
    audit: (raw.audit || {}) as ResumeIntelligenceReport,
    overallScore: Number(raw.overallScore || 0),
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export async function listSavedResumes(): Promise<SavedResumeVersion[]> {
  if (isNeonPostgresConfigured()) {
    const neonList = await listNeonResumes(30);
    if (Array.isArray(neonList)) {
      return neonList.map(normalizeRecord);
    }
  }
  const local = readRuntimeJsonFile<SavedResumeVersion[]>(LOCAL_RESUMES_FILE, []);
  return Array.isArray(local)
    ? local
        .map(normalizeRecord)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    : [];
}

export async function saveResumeVersion(
  record: SavedResumeVersion
): Promise<{ ok: boolean; storage: 'neon-postgres' | 'local-disk' | 'none' }> {
  let neonOk = false;
  if (isNeonPostgresConfigured()) {
    neonOk = await upsertNeonResume({
      id: record.id,
      label: record.label,
      sourceChannel: record.sourceChannel,
      rawText: record.rawText,
      parsed: record.parsed as unknown as Record<string, unknown>,
      audit: record.audit as unknown as Record<string, unknown>,
      overallScore: record.overallScore,
    });
  }

  const existing = readRuntimeJsonFile<SavedResumeVersion[]>(LOCAL_RESUMES_FILE, []);
  const next = Array.isArray(existing) ? existing.filter((r) => r.id !== record.id) : [];
  next.unshift(record);
  const localWrite = writeRuntimeJsonFile(LOCAL_RESUMES_FILE, next.slice(0, 30));

  if (neonOk) return { ok: true, storage: 'neon-postgres' };
  if (localWrite.ok) return { ok: true, storage: 'local-disk' };
  return { ok: false, storage: 'none' };
}

export async function deleteSavedResumeVersion(id: string): Promise<boolean> {
  let deleted = false;
  if (isNeonPostgresConfigured()) {
    deleted = await deleteNeonResume(id);
  }
  const existing = readRuntimeJsonFile<SavedResumeVersion[]>(LOCAL_RESUMES_FILE, []);
  if (Array.isArray(existing)) {
    const filtered = existing.filter((r) => r.id !== id);
    if (filtered.length !== existing.length) {
      writeRuntimeJsonFile(LOCAL_RESUMES_FILE, filtered);
      deleted = true;
    }
  }
  return deleted;
}
