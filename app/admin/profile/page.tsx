'use client';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  Save,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Globe,
  Plus,
  Trash2,
  Pause,
  Play,
  RefreshCw,
  Loader2,
  Sparkles,
  ExternalLink,
  X,
  Download,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  type CandidateGeoScope,
  CandidateProfile,
  FORK_PROFILE_TEMPLATES,
  GEO_SCOPE_OPTIONS,
  PROFILE_PRESET_METADATA,
  resolveCandidateGeoScope,
  sanitizeProofMetrics,
} from '@/lib/profile-presets';
import { computeAutofillReadiness } from '@/lib/autofill';
import { useToast } from '@/components/ToastProvider';
import { safeExternalUrl } from '@/lib/utils';
import OperationProgress from '@/components/OperationProgress';

interface CareerSourceItem {
  id: string;
  companyName: string;
  careersUrl: string;
  adapterType: string;
  adapterConfig?: Record<string, unknown>;
  regionTag: string;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastStatus: string;
  lastJobCount: number;
  lastError: string;
}

interface StarterPackItem {
  id: string;
  label: string;
  description: string;
  count: number;
}

interface ProbePreview {
  ok: boolean;
  companyName: string;
  careersUrl: string;
  adapterType: string;
  adapterConfig?: Record<string, unknown>;
  jobCount: number;
  sampleTitles: string[];
  error?: string;
}

interface ResumePreviewState {
  parsed: Partial<CandidateProfile>;
  engineName: string;
  warnings: string[];
  extractedMetrics: string[];
  extractedSkills: string[];
  extractedRoles: string[];
  extractedCities: string[];
  applyMetrics: boolean;
  applySkills: boolean;
  applyRoles: boolean;
  applyCities: boolean;
  applySalary: boolean;
  applyContact: boolean;
  wouldDropMetrics: boolean;
  wouldDropSkills: boolean;
  wouldDropPortfolio: boolean;
}

function normalizeCareerSource(raw: Record<string, unknown>): CareerSourceItem {
  return {
    id: String(raw.id || ''),
    companyName: String(raw.company_name ?? raw.companyName ?? 'Company'),
    careersUrl: String(raw.career_url ?? raw.careersUrl ?? ''),
    adapterType: String(raw.adapter_type ?? raw.adapterType ?? 'auto'),
    adapterConfig:
      (raw.adapter_config as Record<string, unknown> | undefined) ??
      (raw.adapterConfig as Record<string, unknown> | undefined) ??
      {},
    regionTag: String(raw.category_tag ?? raw.regionTag ?? 'Direct Careers'),
    enabled: raw.enabled !== false,
    lastCheckedAt:
      typeof raw.last_checked_at === 'string'
        ? raw.last_checked_at
        : typeof raw.lastCheckedAt === 'string'
        ? raw.lastCheckedAt
        : null,
    lastStatus: String(raw.last_status ?? raw.lastStatus ?? 'pending'),
    lastJobCount: Number(raw.last_job_count ?? raw.lastJobCount ?? 0),
    lastError: String(raw.last_error ?? raw.lastError ?? ''),
  };
}

function normalizeProbePreview(raw: Record<string, unknown>): ProbePreview {
  const sampleRaw = Array.isArray(raw.sample_roles)
    ? raw.sample_roles
    : Array.isArray(raw.sampleTitles)
    ? raw.sampleTitles
    : [];
  const sampleTitles = sampleRaw
    .map((item) =>
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
        ? String((item as Record<string, unknown>).title || '')
        : ''
    )
    .filter(Boolean)
    .slice(0, 6);

  return {
    ok: Boolean(raw.ok),
    companyName: String(raw.company_name ?? raw.companyName ?? ''),
    careersUrl: String(raw.career_url ?? raw.careersUrl ?? ''),
    adapterType: String(raw.adapter_type ?? raw.adapterType ?? 'auto'),
    adapterConfig:
      (raw.adapter_config as Record<string, unknown> | undefined) ??
      (raw.adapterConfig as Record<string, unknown> | undefined) ??
      {},
    jobCount: Number(raw.jobs_found ?? raw.jobCount ?? 0),
    sampleTitles,
    error: typeof raw.error === 'string' ? raw.error : undefined,
  };
}

type ProfileTab = 'resume' | 'targeting' | 'sources';

export default function ProfileWorkspacePage() {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<ProfileTab>('resume');
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pdfMeta, setPdfMeta] = useState<{ exists: boolean; filename?: string; sizeBytes?: number; updatedAt?: string | null }>({ exists: false });
  const [uploadingPdfVault, setUploadingPdfVault] = useState(false);

  // Resume upload/parse state
  const [resumeText, setResumeText] = useState('');
  const [driveLink, setDriveLink] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parsingContext, setParsingContext] = useState('');
  const [parsingSource, setParsingSource] = useState<'pdf' | 'link_text'>('pdf');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Raw textarea helpers for clean editing
  const [metricsText, setMetricsText] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [rolesText, setRolesText] = useState('');
  const [citiesText, setCitiesText] = useState('');

  // Live Career Sources state
  const [sources, setSources] = useState<CareerSourceItem[]>([]);
  const [packs, setPacks] = useState<StarterPackItem[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newRegion, setNewRegion] = useState('India');
  const [probing, setProbing] = useState(false);
  const [probePreview, setProbePreview] = useState<ProbePreview | null>(null);
  const [testingSourceId, setTestingSourceId] = useState<string | null>(null);
  const [testingAllSources, setTestingAllSources] = useState(false);
  const [importingPackId, setImportingPackId] = useState<string | null>(null);
  const [resumePreview, setResumePreview] = useState<ResumePreviewState | null>(null);
  const previewDialogRef = useRef<HTMLDialogElement | null>(null);

  const hydrateFields = (p: CandidateProfile, markDirty = false) => {
    setProfile(p);
    setMetricsText(sanitizeProofMetrics(p.key_metrics || []).join('\n'));
    setSkillsText((p.skills || []).join(', '));
    setRolesText((p.target_roles || []).join('\n'));
    setCitiesText((p.target_cities || []).join(', '));
    setHasUnsavedChanges(markDirty);
  };

  const loadSources = useCallback(async () => {
    setSourcesLoading(true);
    try {
      const res = await fetch('/api/sources');
      if (res.ok) {
        const data = await res.json();
        const rawSources = Array.isArray(data.sources) ? data.sources : [];
        const rawPacks = Array.isArray(data.packs) ? data.packs : [];
        setSources(
          rawSources.map((item: Record<string, unknown>) => normalizeCareerSource(item))
        );
        setPacks(
          rawPacks.map((p: Record<string, unknown>) => ({
            id: String(p.id || ''),
            label: String(p.label ?? p.name ?? p.id ?? 'Pack'),
            description: String(p.description || ''),
            count: Number(p.count || 0),
          }))
        );
      }
    } finally {
      setSourcesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'resume' || tab === 'targeting' || tab === 'sources') {
        setActiveTab(tab);
      }
    }
    Promise.all([
      fetch('/api/profile')
        .then((r) => {
          if (r.status === 401) {
            window.location.href = '/login';
            return null;
          }
          return r.ok ? r.json() : null;
        })
        .then((data) => {
          if (data) hydrateFields(data, false);
        }),
      fetch('/api/resume/file?meta=1')
        .then((r) => (r.ok ? r.json() : null))
        .then((meta) => {
          if (meta && typeof meta.exists === 'boolean') setPdfMeta(meta);
        })
        .catch(() => {}),
      loadSources(),
    ]).finally(() => setLoading(false));
  }, [loadSources]);

  const saveProfile = async (overrideProfile?: CandidateProfile, customNotice?: string) => {
    const base = overrideProfile || profile;
    if (!base) return false;
    setSaving(true);
    if (!customNotice) setNotice(null);
    try {
      const payload: CandidateProfile = overrideProfile || {
        ...base,
        key_metrics: sanitizeProofMetrics(
          metricsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
        ),
        skills: skillsText
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
        target_roles: rolesText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        target_cities: citiesText
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
      };

      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || 'Could not save profile.');
      }
      if (data?.profile) hydrateFields(data.profile, false);
      else setHasUnsavedChanges(false);
      const okMsg = customNotice || 'Profile saved.';
      setNotice({ ok: true, text: okMsg });
      pushToast({ tone: 'success', message: okMsg });
      return true;
    } catch (e) {
      const errMsg = (e as Error).message || 'Could not save profile.';
      setNotice({ ok: false, text: errMsg });
      pushToast({ tone: 'error', message: errMsg });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const stageParsedResume = async (
    parsed: Partial<CandidateProfile>,
    diagnostics?: { engine_used?: string; warnings?: string[] },
    engineFallback?: string
  ) => {
    if (!profile) return;
    const extractedSkills = Array.isArray(parsed.skills)
      ? parsed.skills.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const extractedMetrics = sanitizeProofMetrics(parsed.key_metrics || []);
    const extractedRoles = Array.isArray(parsed.target_roles)
      ? parsed.target_roles.map((r) => String(r).trim()).filter(Boolean)
      : [];
    const extractedCities = Array.isArray(parsed.target_cities)
      ? parsed.target_cities.map((c) => String(c).trim()).filter(Boolean)
      : [];

    const existingMetrics = sanitizeProofMetrics(profile.key_metrics || []);
    const existingSkills = profile.skills || [];
    const existingRoles = profile.target_roles || [];
    const parsedPortfolio = typeof parsed.portfolio === 'string' ? parsed.portfolio.trim() : '';
    const wouldDropMetrics = extractedMetrics.length === 0 && existingMetrics.length > 0;
    const wouldDropSkills = extractedSkills.length === 0 && existingSkills.length > 0;
    const wouldDropPortfolio = !parsedPortfolio && Boolean((profile.portfolio || '').trim());

    const preview: ResumePreviewState = {
      parsed,
      engineName: diagnostics?.engine_used || engineFallback || 'parser',
      warnings: Array.isArray(diagnostics?.warnings) ? diagnostics.warnings : [],
      extractedMetrics,
      extractedSkills,
      extractedRoles,
      extractedCities,
      applyMetrics: extractedMetrics.length > 0,
      applySkills: extractedSkills.length > 0,
      // Protect curated targeting preferences by defaulting overwrite toggles OFF when user already configured them
      applyRoles: extractedRoles.length > 0 && existingRoles.length === 0,
      applyCities: false,
      applySalary: false,
      applyContact: Boolean(parsed.name || parsed.email || parsedPortfolio),
      wouldDropMetrics,
      wouldDropSkills,
      wouldDropPortfolio,
    };

    // Always show the preview dialog before overwriting profile fields
    setResumePreview(preview);
    setTimeout(() => {
      if (previewDialogRef.current && !previewDialogRef.current.open) {
        previewDialogRef.current.showModal();
      }
    }, 0);
  };

  const applyParsedResume = async (overridePreview?: ResumePreviewState) => {
    const activePreview = overridePreview || resumePreview;
    if (!profile || !activePreview) return;
    const { parsed, extractedMetrics, extractedSkills, extractedRoles, extractedCities } =
      activePreview;

    const parsedPortfolio = typeof parsed.portfolio === 'string' ? parsed.portfolio.trim() : '';

    const nextProfile: CandidateProfile = {
      ...profile,
      name: activePreview.applyContact && parsed.name ? parsed.name : profile.name,
      email:
        activePreview.applyContact && typeof parsed.email === 'string' && parsed.email.trim()
          ? parsed.email
          : profile.email,
      portfolio:
        activePreview.applyContact && parsedPortfolio
          ? parsedPortfolio
          : profile.portfolio,
      experience_years:
        typeof parsed.experience_years === 'number'
          ? parsed.experience_years
          : profile.experience_years,
      experience_level: parsed.experience_level || profile.experience_level,
      target_roles:
        activePreview.applyRoles && extractedRoles.length > 0
          ? extractedRoles
          : profile.target_roles,
      target_cities:
        activePreview.applyCities && extractedCities.length > 0
          ? extractedCities
          : profile.target_cities,
      skills: activePreview.applySkills ? extractedSkills : profile.skills,
      key_metrics: activePreview.applyMetrics
        ? extractedMetrics
        : sanitizeProofMetrics(profile.key_metrics || []),
      languages:
        Array.isArray(parsed.languages) && parsed.languages.length > 0
          ? parsed.languages
          : profile.languages,
      min_salary_lpa:
        activePreview.applySalary && parsed.min_salary_lpa
          ? parsed.min_salary_lpa
          : profile.min_salary_lpa,
      min_salary_usd_annual:
        activePreview.applySalary && parsed.min_salary_usd_annual
          ? parsed.min_salary_usd_annual
          : profile.min_salary_usd_annual,
    };

    if (previewDialogRef.current?.open) {
      previewDialogRef.current.close();
    }
    setResumePreview(null);
    hydrateFields(nextProfile, true);

    const warnNote =
      activePreview.warnings.length > 0 ? ` Note: ${activePreview.warnings[0]}` : '';
    const summaryText = `Extracted & saved from resume (${activePreview.engineName}): ${nextProfile.key_metrics.length} proof metric${nextProfile.key_metrics.length === 1 ? '' : 's'}, ${nextProfile.skills.length} core skill${nextProfile.skills.length === 1 ? '' : 's'}, and ${nextProfile.target_roles.length} target role${nextProfile.target_roles.length === 1 ? '' : 's'}.${warnNote}`;

    await saveProfile(nextProfile, summaryText);
  };

  const handleResumeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    setParsingSource('pdf');
    setParsingContext(`${file.name} · ${sizeKb} KB`);
    setParsing(true);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/profile/parse-resume', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.parsed) {
        const fallbackMsg =
          res.status === 504
            ? 'Resume parsing timed out on the server (HTTP 504). Please retry or paste your resume text.'
            : `Could not parse resume PDF (HTTP ${res.status}).`;
        throw new Error(data?.error || fallbackMsg);
      }
      await stageParsedResume(data.parsed, data.diagnostics, data.engine);
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const handleParseTextOrLink = async () => {
    if (!resumeText.trim() && !driveLink.trim()) return;
    setParsingSource('link_text');
    setParsingContext(
      driveLink.trim()
        ? driveLink.trim().slice(0, 64)
        : `Pasted resume text · ${resumeText.trim().length} chars`
    );
    setParsing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/profile/parse-resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: resumeText.trim() || undefined,
          driveUrl: driveLink.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.parsed) {
        const fallbackMsg =
          res.status === 504
            ? 'Resume extraction timed out on the server (HTTP 504). Please retry.'
            : `Could not parse resume (HTTP ${res.status}).`;
        throw new Error(data?.error || fallbackMsg);
      }
      await stageParsedResume(data.parsed, data.diagnostics, data.engine);
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setParsing(false);
    }
  };

  // Career Source actions
  const probeNewSource = async () => {
    if (!newUrl.trim()) return;
    setProbing(true);
    setProbePreview(null);
    setNotice(null);
    try {
      const res = await fetch('/api/sources/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          career_url: newUrl.trim(),
          company_name: newCompany.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setNotice({ ok: false, text: data?.error || 'Could not inspect that URL.' });
        return;
      }
      const normalized = normalizeProbePreview(data as Record<string, unknown>);
      setProbePreview(normalized);
      if (!newCompany.trim() && normalized.companyName) {
        setNewCompany(normalized.companyName);
      }
    } catch {
      setNotice({ ok: false, text: 'Network error while testing career page URL.' });
    } finally {
      setProbing(false);
    }
  };

  const saveNewSource = async () => {
    if (!newUrl.trim()) return;
    setProbing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          career_url: probePreview?.careersUrl || newUrl.trim(),
          company_name: newCompany.trim() || probePreview?.companyName || undefined,
          adapter_type: probePreview?.adapterType,
          adapter_config: probePreview?.adapterConfig,
          category_tag: newRegion,
          enabled: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || 'Could not save career source.');
      }
      const savedName = data?.source?.company_name || data?.source?.companyName || 'company';
      setNewUrl('');
      setNewCompany('');
      setProbePreview(null);
      setNotice({ ok: true, text: `Saved ${savedName} career page.` });
      await loadSources();
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setProbing(false);
    }
  };

  const toggleSourceEnabled = async (src: CareerSourceItem) => {
    await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: src.id,
        company_name: src.companyName,
        career_url: src.careersUrl,
        adapter_type: src.adapterType,
        adapter_config: src.adapterConfig,
        category_tag: src.regionTag,
        last_checked_at: src.lastCheckedAt,
        last_status: src.lastStatus,
        last_job_count: src.lastJobCount,
        last_error: src.lastError,
        enabled: !src.enabled,
      }),
    });
    await loadSources();
  };

  const testExistingSource = async (src: CareerSourceItem) => {
    setTestingSourceId(src.id);
    setNotice(null);
    try {
      const res = await fetch('/api/sources/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId: src.id,
          id: src.id,
          career_url: src.careersUrl,
          company_name: src.companyName,
        }),
      });
      const data = await res.json().catch(() => null);
      const count = Number(data?.jobs_found ?? data?.jobCount ?? 0);
      const adapter = String(data?.adapter_type ?? data?.adapterType ?? 'auto');
      if (data?.ok) {
        setNotice({
          ok: true,
          text: `${src.companyName}: found ${count} live openings via ${adapter}.`,
        });
      } else {
        setNotice({
          ok: false,
          text: `${src.companyName}: ${data?.error || 'no openings detected'}.`,
        });
      }
      await loadSources();
    } finally {
      setTestingSourceId(null);
    }
  };

  const testAllSources = async () => {
    const enabled = sources.filter((s) => s.enabled);
    if (enabled.length === 0) return;
    setTestingAllSources(true);
    setNotice(null);
    let okCount = 0;
    let emptyCount = 0;
    let errorCount = 0;
    let totalJobs = 0;
    try {
      for (let i = 0; i < enabled.length; i += 3) {
        const batch = enabled.slice(i, i + 3);
        const results = await Promise.all(
          batch.map(async (src) => {
            try {
              const res = await fetch('/api/sources/probe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  sourceId: src.id,
                  id: src.id,
                  career_url: src.careersUrl,
                  company_name: src.companyName,
                }),
              });
              return await res.json().catch(() => null);
            } catch {
              return null;
            }
          })
        );
        for (const r of results) {
          if (r?.ok) {
            const count = Number(r.jobs_found ?? r.jobCount ?? 0);
            if (count > 0) {
              okCount++;
              totalJobs += count;
            } else {
              emptyCount++;
            }
          } else {
            errorCount++;
          }
        }
      }
      setNotice({
        ok: errorCount === 0,
        text: `Tested ${enabled.length} enabled sources: ${okCount} with openings (${totalJobs} roles detected), ${emptyCount} empty (0 roles), ${errorCount} failing.`,
      });
      await loadSources();
    } finally {
      setTestingAllSources(false);
    }
  };

  const removeSource = async (id: string) => {
    await fetch(`/api/sources?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadSources();
  };

  const importStarterPack = async (packId: string) => {
    setImportingPackId(packId);
    setNotice(null);
    try {
      const res = await fetch('/api/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import_pack', packId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        const added = Number(data?.addedCount ?? data?.imported ?? 0);
        setNotice({
          ok: true,
          text: `Added ${added} new ${added === 1 ? 'company' : 'companies'} from starter pack.`,
        });
        await loadSources();
      }
    } finally {
      setImportingPackId(null);
    }
  };

  if (loading || !profile) {
    return (
      <div className="py-20 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-500" /> Loading profile...
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Profile
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Keep your resume proof, job preferences, and tracked company career pages up to date.
          </p>
        </div>
        {(activeTab !== 'sources' || hasUnsavedChanges) && (
          <div className="flex items-center gap-3 shrink-0">
            {hasUnsavedChanges && (
              <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                Unsaved changes
              </span>
            )}
            <Button
              type="button"
              onClick={() => saveProfile()}
              disabled={saving}
              className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs font-medium h-8 px-4 shrink-0"
            >
              <Save className="h-3.5 w-3.5 mr-1.5" />
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        )}
      </div>

      <OperationProgress
        mode="overlay"
        active={parsing}
        title={
          parsingSource === 'pdf'
            ? 'Extracting your resume PDF'
            : 'Extracting details from your resume'
        }
        subtitle="Reading text and structuring your verified skills, metrics, and target roles."
        contextLabel={parsingContext}
        stepIntervalMs={2200}
        steps={
          parsingSource === 'pdf'
            ? [
                {
                  label: 'Decompressing PDF & decoding embedded fonts',
                  detail: 'Handles Canva, Figma, Google Docs, and Word PDF exports cleanly.',
                },
                {
                  label: 'Structuring skills, quantified proof & target roles',
                  detail: 'Uses OpenRouter free models with an offline parser safety net.',
                },
                {
                  label: 'Updating & saving your profile fields',
                  detail: 'Replaces verified metrics and core skills strictly from this resume.',
                },
              ]
            : [
                {
                  label: 'Fetching & cleaning resume text',
                  detail: 'Strips markup and isolates experience, projects, and metrics.',
                },
                {
                  label: 'Structuring skills, quantified proof & target roles',
                  detail: 'Uses OpenRouter free models with an offline parser safety net.',
                },
                {
                  label: 'Updating & saving your profile fields',
                  detail: 'Replaces verified metrics and core skills strictly from this resume.',
                },
              ]
        }
      />

      {notice && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs flex items-center gap-2.5 ${
            notice.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
          }`}
        >
          {notice.ok ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* 3 Guided Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'resume', label: '1. Resume & Proof' },
          { id: 'targeting', label: '2. Target Roles & Pay' },
          { id: 'sources', label: `3. Career Sources (${sources.filter((s) => s.enabled).length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as ProfileTab)}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'border-emerald-600 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: RESUME & PROOF */}
      {activeTab === 'resume' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  Import from Resume
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Upload a PDF, paste a Google Drive resume link, or paste resume text to auto-fill your skills and metrics.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href="/admin/resume"
                  className="px-3 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                >
                  Open Resume Studio
                  <ExternalLink className="h-3 w-3" />
                </Link>
                <label className="px-3.5 py-2 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="h-3.5 w-3.5" />
                  {parsing ? 'Reading...' : 'Upload PDF'}
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={handleResumeFile}
                    disabled={parsing}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="url"
                value={driveLink}
                onChange={(e) => setDriveLink(e.target.value)}
                placeholder="Or paste public Google Drive / Docs resume link..."
                className="sm:col-span-9 bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <Button
                type="button"
                variant="outline"
                onClick={handleParseTextOrLink}
                disabled={parsing || (!driveLink.trim() && !resumeText.trim())}
                className="sm:col-span-3 text-xs h-8"
              >
                <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Extract Details
              </Button>
            </div>

            <textarea
              rows={3}
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              placeholder="Or paste plain resume text here..."
              className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Your Name
                </label>
                <input
                  type="text"
                  value={profile.name}
                  onChange={(e) => {
                    setProfile({ ...profile, name: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Contact Email (private)
                </label>
                <input
                  type="email"
                  value={profile.email}
                  onChange={(e) => {
                    setProfile({ ...profile, email: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Portfolio URL
                </label>
                <input
                  type="url"
                  value={profile.portfolio}
                  onChange={(e) => {
                    setProfile({ ...profile, portfolio: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
              {(() => {
                const readiness = computeAutofillReadiness(profile, pdfMeta.exists);
                return (
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Application Autofill Details (private — used by Copy Autofill Packet)
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums border ${
                            readiness.pct >= 90
                              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {readiness.pct}% ready ({readiness.readyCount}/{readiness.totalCount})
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {readiness.missingLabels.length > 0
                          ? `Still missing: ${readiness.missingLabels.join(', ')}.`
                          : 'All core ATS application fields + resume PDF are ready in 1 click.'}
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* Original Resume PDF Vault (<= 2 MB) */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[var(--bg-canvas)] p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs min-w-0">
                  <div className="font-medium text-slate-900 dark:text-white">
                    Original Resume PDF Vault (≤ 2 MB)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {pdfMeta.exists
                      ? `${pdfMeta.filename || 'resume.pdf'} · ${Math.max(1, Math.round((pdfMeta.sizeBytes || 0) / 1024))} KB stored privately in Neon`
                      : 'Upload your final PDF once so every job drawer has 1-click Download Resume PDF.'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingPdfVault ? 'Saving...' : pdfMeta.exists ? 'Replace PDF' : 'Save PDF to Vault'}
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      className="hidden"
                      disabled={uploadingPdfVault}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setUploadingPdfVault(true);
                        try {
                          const fd = new FormData();
                          fd.append('file', file);
                          const res = await fetch('/api/resume/file', { method: 'POST', body: fd });
                          const data = await res.json().catch(() => null);
                          if (!res.ok || !data?.ok) {
                            throw new Error(data?.error || 'Could not upload PDF to vault.');
                          }
                          setPdfMeta(data);
                          setNotice({ ok: true, text: `Saved ${data.filename} to your private Resume PDF Vault.` });
                          pushToast({ tone: 'success', title: 'PDF Vault updated', message: `${data.filename} ready for 1-click download.` });
                        } catch (err) {
                          const msg = (err as Error).message;
                          setNotice({ ok: false, text: msg });
                          pushToast({ tone: 'error', message: msg });
                        } finally {
                          setUploadingPdfVault(false);
                        }
                      }}
                    />
                  </label>
                  {pdfMeta.exists && (
                    <>
                      <a
                        href="/api/resume/file"
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[var(--bg-card)] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch('/api/resume/file', { method: 'DELETE' });
                          if (res.ok) {
                            setPdfMeta({ exists: false });
                            pushToast({ tone: 'info', message: 'Removed PDF from vault.' });
                          }
                        }}
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-500 cursor-pointer"
                        aria-label="Remove stored PDF"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  placeholder="First name"
                  value={profile.first_name || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, first_name: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Last name"
                  value={profile.last_name || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, last_name: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="tel"
                  placeholder="Phone (+91 ...)"
                  value={profile.phone || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, phone: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Country (e.g. India)"
                  value={profile.country || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, country: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Current city (e.g. Hyderabad)"
                  value={profile.current_city || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, current_city: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="url"
                  placeholder="LinkedIn URL"
                  value={profile.linkedin_url || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, linkedin_url: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Current company (or N/A)"
                  value={profile.current_company || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, current_company: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Current designation"
                  value={profile.current_designation || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, current_designation: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Notice period (e.g. Immediate)"
                  value={profile.notice_period || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, notice_period: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="Current CTC (LPA or N/A)"
                  value={profile.current_ctc_lpa || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, current_ctc_lpa: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  placeholder="EEO Gender (optional)"
                  value={profile.eeo_gender || ''}
                  onChange={(e) => {
                    setProfile({ ...profile, eeo_gender: e.target.value });
                    setHasUnsavedChanges(true);
                  }}
                  className="bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Structured Work History Editor */}
              <div className="pt-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Work History (optional — included in Copy Autofill Packet)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = [
                        ...(profile.work_history || []),
                        { company: '', title: '', start: '', end: '', current: false },
                      ].slice(0, 10);
                      setProfile({ ...profile, work_history: next });
                      setHasUnsavedChanges(true);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> Add Role
                  </button>
                </div>
                {(profile.work_history || []).length > 0 && (
                  <div className="space-y-2">
                    {(profile.work_history || []).map((entry, idx) => (
                      <div
                        key={idx}
                        className="animate-pop-in grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[var(--bg-canvas)] p-2.5"
                      >
                        <input
                          type="text"
                          placeholder="Company"
                          value={entry.company}
                          onChange={(e) => {
                            const next = [...(profile.work_history || [])];
                            next[idx] = { ...entry, company: e.target.value };
                            setProfile({ ...profile, work_history: next });
                            setHasUnsavedChanges(true);
                          }}
                          className="sm:col-span-3 bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Role / Title"
                          value={entry.title}
                          onChange={(e) => {
                            const next = [...(profile.work_history || [])];
                            next[idx] = { ...entry, title: e.target.value };
                            setProfile({ ...profile, work_history: next });
                            setHasUnsavedChanges(true);
                          }}
                          className="sm:col-span-3 bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Start (e.g. Aug 2026)"
                          value={entry.start}
                          onChange={(e) => {
                            const next = [...(profile.work_history || [])];
                            next[idx] = { ...entry, start: e.target.value };
                            setProfile({ ...profile, work_history: next });
                            setHasUnsavedChanges(true);
                          }}
                          className="sm:col-span-2 bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="End (or Present)"
                          value={entry.current ? 'Present' : entry.end}
                          disabled={Boolean(entry.current)}
                          onChange={(e) => {
                            const next = [...(profile.work_history || [])];
                            next[idx] = { ...entry, end: e.target.value };
                            setProfile({ ...profile, work_history: next });
                            setHasUnsavedChanges(true);
                          }}
                          className="sm:col-span-2 bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-xs disabled:opacity-60"
                        />
                        <label className="sm:col-span-1 flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.current)}
                            onChange={(e) => {
                              const next = [...(profile.work_history || [])];
                              next[idx] = { ...entry, current: e.target.checked };
                              setProfile({ ...profile, work_history: next });
                              setHasUnsavedChanges(true);
                            }}
                            className="accent-emerald-600"
                          />
                          Now
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const next = (profile.work_history || []).filter((_, i) => i !== idx);
                            setProfile({ ...profile, work_history: next });
                            setHasUnsavedChanges(true);
                          }}
                          aria-label="Remove role"
                          className="sm:col-span-1 p-1 text-slate-400 hover:text-rose-500 justify-self-end cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Verified Proof Metrics (one per line ·{' '}
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {metricsText.split('\n').map((s) => s.trim()).filter(Boolean).length}
                  </span>
                  )
                </label>
                {metricsText.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMetricsText('');
                      setHasUnsavedChanges(true);
                    }}
                    className="text-[11px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                rows={5}
                value={metricsText}
                onChange={(e) => {
                  setMetricsText(e.target.value);
                  setHasUnsavedChanges(true);
                }}
                placeholder="Upload your resume above to auto-extract quantified achievements, or enter one metric per line (e.g. Increased checkout conversion by 18% across 25k users)."
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Core Skills (comma-separated ·{' '}
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {skillsText.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).length}
                  </span>
                  )
                </label>
                {skillsText.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSkillsText('');
                      setHasUnsavedChanges(true);
                    }}
                    className="text-[11px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={skillsText}
                onChange={(e) => {
                  setSkillsText(e.target.value);
                  setHasUnsavedChanges(true);
                }}
                placeholder="Upload your resume above to auto-populate skills from your Skills & Experience sections, or enter comma-separated skills."
                className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TARGET ROLES & PAY */}
      {activeTab === 'targeting' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Job Titles (one per line)
                </label>
                <textarea
                  rows={6}
                  value={rolesText}
                  onChange={(e) => {
                    setRolesText(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Preferred Cities (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={citiesText}
                    onChange={(e) => {
                      setCitiesText(e.target.value);
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="Hyderabad, Remote"
                    className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Years of Experience
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={profile.experience_years}
                      onChange={(e) => {
                        setProfile({ ...profile, experience_years: Number(e.target.value) || 0 });
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Level Label
                    </label>
                    <input
                      type="text"
                      value={profile.experience_level}
                      onChange={(e) => {
                        setProfile({ ...profile, experience_level: e.target.value });
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Min Salary (INR LPA)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={profile.min_salary_lpa}
                      onChange={(e) => {
                        setProfile({ ...profile, min_salary_lpa: Number(e.target.value) || 8 });
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Min Remote Pay (USD/yr)
                    </label>
                    <input
                      type="number"
                      min={5000}
                      step={1000}
                      value={profile.min_salary_usd_annual}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          min_salary_usd_annual: Number(e.target.value) || 30000,
                        });
                        setHasUnsavedChanges(true);
                      }}
                      className="w-full bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <fieldset className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <legend className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Geo &amp; Relocation Scope
                  </legend>
                  <div className="grid grid-cols-1 gap-2">
                    {GEO_SCOPE_OPTIONS.map((opt) => {
                      const currentScope = resolveCandidateGeoScope(profile);
                      const selected = currentScope === opt.value;
                      return (
                        <label
                          key={opt.value}
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            selected
                              ? 'border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/25'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[var(--bg-canvas)] hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <input
                            type="radio"
                            name="geo_scope"
                            value={opt.value}
                            checked={selected}
                            onChange={() => {
                              const nextScope: CandidateGeoScope = opt.value;
                              const cities = citiesText
                                .split(/[,\n]/)
                                .map((c) => c.trim())
                                .filter(Boolean);
                              const mergedRegions = Array.from(
                                new Set([
                                  ...cities.filter((c) => !/^remote$/i.test(c)),
                                  ...opt.preferredRegions,
                                ])
                              );
                              setProfile({
                                ...profile,
                                geo_scope: nextScope,
                                open_to_relocation: opt.openToRelocation,
                                relocation_preference: {
                                  ...profile.relocation_preference,
                                  willing: opt.openToRelocation,
                                  preferred_regions: mergedRegions,
                                },
                              });
                              setHasUnsavedChanges(true);
                            }}
                            className="mt-0.5 accent-emerald-600"
                          />
                          <div>
                            <div className="font-medium text-slate-900 dark:text-white">
                              {opt.label}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {opt.description}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Discovery Feed Controls
                  </div>
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(profile.enable_third_party_feeds)}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          enable_third_party_feeds: e.target.checked,
                        });
                        setHasUnsavedChanges(true);
                      }}
                      className="accent-emerald-600 rounded"
                    />
                    <span>Include third-party remote job feeds (RemoteOK, Arbeitnow, Himalayas)</span>
                  </label>
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(profile.enable_internshala)}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          enable_internshala: e.target.checked,
                        });
                        setHasUnsavedChanges(true);
                      }}
                      className="accent-emerald-600 rounded"
                    />
                    <span>Include Internshala fresher / internship listings</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
              Quick-Start Role Presets
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Updates target job titles, salary floors, and city focus while keeping your own name,
              resume metrics, and core skills intact. Click Save Changes afterward to keep it.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              {PROFILE_PRESET_METADATA.map((meta) => (
                <button
                  key={meta.key}
                  type="button"
                  onClick={() => {
                    const tpl = FORK_PROFILE_TEMPLATES[meta.key];
                    if (meta.key === 'blank_fork') {
                      hydrateFields(
                        {
                          ...tpl,
                          name: profile.name || tpl.name,
                          email: profile.email || '',
                        },
                        true
                      );
                    } else {
                      hydrateFields(
                        {
                          ...profile,
                          target_roles: tpl.target_roles,
                          target_cities: tpl.target_cities,
                          geo_scope: tpl.geo_scope || resolveCandidateGeoScope(tpl),
                          open_to_relocation: tpl.open_to_relocation,
                          relocation_preference: tpl.relocation_preference,
                          min_salary_lpa: tpl.min_salary_lpa,
                          min_salary_usd_annual: tpl.min_salary_usd_annual,
                          experience_level: tpl.experience_level,
                          experience_years: tpl.experience_years,
                        },
                        true
                      );
                    }
                  }}
                  className="text-left p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-canvas)] hover:border-emerald-500 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {meta.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {meta.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LIVE UPDATABLE COMPANY CAREER SOURCES */}
      {activeTab === 'sources' && (
        <div className="space-y-6">
          {/* Add Any Company Career URL */}
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                Add a Company Career Page
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Paste any company’s official careers URL (Greenhouse, Lever, Ashby, Workday,
                Workable, SmartRecruiters, Recruitee, Keka, Darwinbox, or custom career site).
                KaisifOS auto-detects the format and keeps it synced in your database.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="url"
                value={newUrl}
                onChange={(e) => {
                  setNewUrl(e.target.value);
                  setProbePreview(null);
                }}
                placeholder="https://company.com/careers or https://boards.greenhouse.io/company"
                className="sm:col-span-6 bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder="Company name (auto-filled)"
                className="sm:col-span-3 bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <select
                aria-label="Region tag"
                value={newRegion}
                onChange={(e) => setNewRegion(e.target.value)}
                className="sm:col-span-3 bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                <option value="Hyderabad">Hyderabad</option>
                <option value="India">India</option>
                <option value="Global Remote">Global Remote</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={probeNewSource}
                disabled={probing || !newUrl.trim()}
                className="text-xs h-8"
              >
                {probing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                ) : (
                  <Globe className="h-3.5 w-3.5 mr-1.5" />
                )}
                Auto-Detect &amp; Test
              </Button>
              <Button
                type="button"
                onClick={saveNewSource}
                disabled={probing || !newUrl.trim()}
                className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs h-8"
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" /> Save Career Page
              </Button>
            </div>

            <OperationProgress
              mode="inline"
              active={probing}
              title="Inspecting company career page"
              subtitle="Checking ATS boards, structured Schema.org postings, and live job listings."
              contextLabel={newUrl.trim()}
              stepIntervalMs={1600}
              steps={[
                {
                  label: 'Resolving public career endpoint',
                  detail: 'Verifies safe HTTPS destination and detects Greenhouse, Lever, Ashby, Workday, or custom sites.',
                },
                {
                  label: 'Sampling live openings',
                  detail: 'Confirms real roles are readable before saving to your scanner.',
                },
              ]}
            />

            {probePreview && (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-900 dark:text-white">
                    {probePreview.companyName} ·{' '}
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      {probePreview.adapterType}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {probePreview.jobCount} openings found
                  </span>
                </div>
                {probePreview.sampleTitles.length > 0 && (
                  <div className="text-slate-600 dark:text-slate-400">
                    Sample roles: {probePreview.sampleTitles.join(' · ')}
                  </div>
                )}
                {probePreview.error && (
                  <div className="text-amber-700 dark:text-amber-300">{probePreview.error}</div>
                )}
              </div>
            )}
          </div>

          {/* 1-Click Curated Packs */}
          {packs.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {packs.map((pack) => (
                <div
                  key={pack.id}
                  className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {pack.label}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      {pack.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => importStarterPack(pack.id)}
                    disabled={importingPackId === pack.id}
                    className="w-full px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[var(--bg-canvas)] hover:border-emerald-500 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {importingPackId === pack.id
                      ? 'Adding pack...'
                      : `Add Pack (${pack.count} companies)`}
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Tracked Company Sources Table */}
          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl responsive-table-wrap overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Tracked Company Career Pages ({sources.length})
                </span>
                <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                  {sources.filter((s) => s.enabled && s.lastStatus === 'ok').length} healthy
                </span>
                {sources.filter((s) => s.enabled && s.lastStatus === 'error').length > 0 && (
                  <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/35 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60">
                    {sources.filter((s) => s.enabled && s.lastStatus === 'error').length} errors
                  </span>
                )}
                {sources.filter((s) => s.enabled && s.lastStatus === 'empty').length > 0 && (
                  <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/35 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                    {sources.filter((s) => s.enabled && s.lastStatus === 'empty').length} empty
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {sourcesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />}
                <Button
                  type="button"
                  variant="outline"
                  onClick={testAllSources}
                  disabled={testingAllSources || sources.filter((s) => s.enabled).length === 0}
                  className="text-xs h-7 px-2.5"
                >
                  <RefreshCw className={`h-3 w-3 mr-1.5 ${testingAllSources ? 'animate-spin' : ''}`} />
                  {testingAllSources ? 'Testing all...' : 'Test All Active'}
                </Button>
              </div>
            </div>

            <table className="w-full text-left border-collapse responsive-table">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[var(--bg-subtle)] text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2.5 px-5">Company</th>
                  <th scope="col" className="py-2.5 px-3">Detected Format</th>
                  <th scope="col" className="py-2.5 px-3">Status</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Jobs</th>
                  <th scope="col" className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {sources.map((src) => {
                  const href = safeExternalUrl(src.careersUrl);
                  const isGh404 =
                    src.lastStatus === 'error' &&
                    (/greenhouse/i.test(src.adapterType) || /greenhouse/i.test(src.careersUrl));
                  return (
                    <tr
                      key={src.id}
                      className={`perf-row hover:bg-slate-50 dark:hover:bg-slate-800/35 ${
                        !src.enabled ? 'opacity-60' : ''
                      }`}
                    >
                      <td data-label="Company" className="py-3 px-5">
                        <div className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{src.companyName}</span>
                          {href !== '#' && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-slate-400 hover:text-emerald-500"
                              aria-label={`Open ${src.companyName} careers`}
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                          {src.regionTag} · {src.careersUrl}
                        </div>
                        {src.lastStatus === 'error' && src.lastError && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5 max-w-sm">
                            {src.lastError}
                            {isGh404 ? ' — Check official company careers URL (Workday/Ashby/Greenhouse EU).' : ''}
                          </div>
                        )}
                      </td>
                      <td data-label="Format" className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {src.adapterType}
                      </td>
                      <td data-label="Status" className="py-3 px-3">
                        <span
                          className={`text-xs ${
                            !src.enabled
                              ? 'text-slate-400'
                              : src.lastStatus === 'ok'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : src.lastStatus === 'empty'
                              ? 'text-amber-600 dark:text-amber-400'
                              : src.lastStatus === 'error'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {!src.enabled
                            ? 'Paused'
                            : src.lastStatus === 'ok'
                            ? 'Verified'
                            : src.lastStatus === 'empty'
                            ? 'No openings'
                            : src.lastStatus === 'error'
                            ? 'Check failed'
                            : 'Ready'}
                        </span>
                      </td>
                      <td data-label="Jobs" className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {src.lastJobCount}
                      </td>
                      <td data-label="Actions" className="py-3 px-5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => testExistingSource(src)}
                            disabled={testingSourceId === src.id || testingAllSources}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-emerald-600 cursor-pointer"
                            title="Test source now"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${
                                testingSourceId === src.id ? 'animate-spin' : ''
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleSourceEnabled(src)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            title={src.enabled ? 'Pause scanning' : 'Resume scanning'}
                          >
                            {src.enabled ? (
                              <Pause className="h-3.5 w-3.5" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSource(src.id)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Remove source"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Resume Extraction Preview Dialog (Prevents silent profile wipes) */}
      <dialog
        ref={previewDialogRef}
        aria-labelledby="resume-preview-title"
        onClose={() => setResumePreview(null)}
        className="w-full max-w-xl m-auto p-0 rounded-xl bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 shadow-2xl text-left text-slate-900 dark:text-slate-100"
      >
        {resumePreview && (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            <div className="px-5 py-4 flex items-center justify-between">
              <div>
                <h2 id="resume-preview-title" className="text-sm font-display font-semibold">
                  Review Extracted Resume Details
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Parsed via <span className="font-mono">{resumePreview.engineName}</span>. Confirm before updating your active profile.
                </p>
              </div>
              <button
                type="button"
                onClick={() => previewDialogRef.current?.close()}
                aria-label="Close preview"
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[65vh] overflow-y-auto text-xs">
              {(resumePreview.wouldDropMetrics || resumePreview.wouldDropSkills || resumePreview.wouldDropPortfolio) && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <strong>Existing data protected:</strong>{' '}
                    {[
                      resumePreview.wouldDropMetrics ? 'no clean proof metrics extracted' : '',
                      resumePreview.wouldDropSkills ? 'no core skills extracted' : '',
                      resumePreview.wouldDropPortfolio ? 'no portfolio URL found in resume (current URL preserved)' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    .
                  </div>
                </div>
              )}

              {resumePreview.warnings.length > 0 && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[var(--bg-canvas)] border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                  {resumePreview.warnings.join(' · ')}
                </div>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resumePreview.applyContact}
                  onChange={(e) =>
                    setResumePreview({ ...resumePreview, applyContact: e.target.checked })
                  }
                  className="mt-0.5 accent-emerald-600"
                />
                <div>
                  <div className="font-medium">Contact &amp; Portfolio</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {resumePreview.parsed.name || profile.name}
                    {resumePreview.parsed.email ? ` · ${resumePreview.parsed.email}` : ''}
                    {resumePreview.parsed.portfolio ? ` · ${resumePreview.parsed.portfolio}` : ''}
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resumePreview.applyMetrics}
                  onChange={(e) =>
                    setResumePreview({ ...resumePreview, applyMetrics: e.target.checked })
                  }
                  className="mt-0.5 accent-emerald-600"
                />
                <div className="flex-1">
                  <div className="font-medium">
                    Verified Proof Metrics ({resumePreview.extractedMetrics.length} found)
                  </div>
                  {resumePreview.extractedMetrics.length > 0 ? (
                    <ul className="mt-1 space-y-1 text-[11px] text-slate-600 dark:text-slate-300 list-disc pl-4">
                      {resumePreview.extractedMetrics.slice(0, 6).map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      0 clean quantified metrics extracted. Leave unchecked to keep existing metrics.
                    </div>
                  )}
                </div>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resumePreview.applySkills}
                  onChange={(e) =>
                    setResumePreview({ ...resumePreview, applySkills: e.target.checked })
                  }
                  className="mt-0.5 accent-emerald-600"
                />
                <div className="flex-1">
                  <div className="font-medium">
                    Core Skills ({resumePreview.extractedSkills.length} found)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {resumePreview.extractedSkills.join(', ') || 'None extracted.'}
                  </div>
                </div>
              </label>

              {resumePreview.extractedRoles.length > 0 && (
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resumePreview.applyRoles}
                    onChange={(e) =>
                      setResumePreview({ ...resumePreview, applyRoles: e.target.checked })
                    }
                    className="mt-0.5 accent-emerald-600"
                  />
                  <div className="flex-1">
                    <div className="font-medium">
                      Target Roles ({resumePreview.extractedRoles.length} detected — leave unchecked to keep curated roles)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {resumePreview.extractedRoles.join(' · ')}
                    </div>
                  </div>
                </label>
              )}

              {resumePreview.extractedCities.length > 0 && (
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resumePreview.applyCities}
                    onChange={(e) =>
                      setResumePreview({ ...resumePreview, applyCities: e.target.checked })
                    }
                    className="mt-0.5 accent-emerald-600"
                  />
                  <div className="flex-1">
                    <div className="font-medium">
                      Preferred Cities ({resumePreview.extractedCities.join(', ')})
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Unchecked by default to preserve your location targeting ({profile.target_cities.join(', ')}).
                    </div>
                  </div>
                </label>
              )}

              {(resumePreview.parsed.min_salary_lpa || resumePreview.parsed.min_salary_usd_annual) && (
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resumePreview.applySalary}
                    onChange={(e) =>
                      setResumePreview({ ...resumePreview, applySalary: e.target.checked })
                    }
                    className="mt-0.5 accent-emerald-600"
                  />
                  <div className="flex-1">
                    <div className="font-medium">
                      Salary Floors (₹{resumePreview.parsed.min_salary_lpa || profile.min_salary_lpa} LPA · ${Number(resumePreview.parsed.min_salary_usd_annual || profile.min_salary_usd_annual).toLocaleString()}/yr)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Unchecked by default to preserve your current floors (₹{profile.min_salary_lpa} LPA · ${profile.min_salary_usd_annual.toLocaleString()}/yr).
                    </div>
                  </div>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 flex items-center justify-end gap-2 bg-slate-50 dark:bg-[var(--bg-subtle)]">
              <Button
                type="button"
                variant="outline"
                onClick={() => previewDialogRef.current?.close()}
                className="text-xs h-8"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => applyParsedResume()}
                disabled={saving}
                className="bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-[#0B0F17] text-xs h-8"
              >
                <Save className="h-3.5 w-3.5 mr-1.5" />
                Apply &amp; Save Profile
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
