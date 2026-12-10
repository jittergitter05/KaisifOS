'use client';
import React, { useEffect, useState, useCallback } from 'react';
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
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  CandidateProfile,
  FORK_PROFILE_TEMPLATES,
  PROFILE_PRESET_METADATA,
} from '@/lib/profile-presets';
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

type ProfileTab = 'resume' | 'targeting' | 'sources';

export default function ProfileWorkspacePage() {
  const [activeTab, setActiveTab] = useState<ProfileTab>('resume');
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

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
  const [importingPackId, setImportingPackId] = useState<string | null>(null);

  const hydrateFields = (p: CandidateProfile, markDirty = false) => {
    setProfile(p);
    setMetricsText((p.key_metrics || []).join('\n'));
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
        setSources(Array.isArray(data.sources) ? data.sources : []);
        setPacks(Array.isArray(data.packs) ? data.packs : []);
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
        key_metrics: metricsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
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
      setNotice({ ok: true, text: customNotice || 'Profile saved.' });
      return true;
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message || 'Could not save profile.' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const applyParsedResume = async (
    parsed: Partial<CandidateProfile>,
    diagnostics?: { engine_used?: string; warnings?: string[] },
    engineFallback?: string
  ) => {
    if (!profile) return;
    const extractedSkills = Array.isArray(parsed.skills) ? parsed.skills : [];
    const extractedMetrics = Array.isArray(parsed.key_metrics) ? parsed.key_metrics : [];
    const extractedRoles =
      Array.isArray(parsed.target_roles) && parsed.target_roles.length > 0
        ? parsed.target_roles
        : profile.target_roles;
    const extractedCities =
      Array.isArray(parsed.target_cities) && parsed.target_cities.length > 0
        ? parsed.target_cities
        : profile.target_cities;

    const nextProfile: CandidateProfile = {
      ...profile,
      name: parsed.name || profile.name,
      email: typeof parsed.email === 'string' ? parsed.email : profile.email,
      portfolio: typeof parsed.portfolio === 'string' ? parsed.portfolio : '',
      experience_years:
        typeof parsed.experience_years === 'number'
          ? parsed.experience_years
          : profile.experience_years,
      experience_level: parsed.experience_level || profile.experience_level,
      target_roles: extractedRoles,
      target_cities: extractedCities,
      skills: extractedSkills,
      key_metrics: extractedMetrics,
      languages:
        Array.isArray(parsed.languages) && parsed.languages.length > 0
          ? parsed.languages
          : profile.languages,
      min_salary_lpa: parsed.min_salary_lpa || profile.min_salary_lpa,
      min_salary_usd_annual: parsed.min_salary_usd_annual || profile.min_salary_usd_annual,
    };

    // Immediately reflect extracted skills & proof metrics in the editor
    hydrateFields(nextProfile, true);

    const engineName = diagnostics?.engine_used || engineFallback || 'parser';
    const warnNote =
      Array.isArray(diagnostics?.warnings) && diagnostics.warnings.length > 0
        ? ` Note: ${diagnostics.warnings[0]}`
        : '';
    const summaryText = `Extracted & saved from resume (${engineName}): ${extractedMetrics.length} proof metric${extractedMetrics.length === 1 ? '' : 's'}, ${extractedSkills.length} core skill${extractedSkills.length === 1 ? '' : 's'}, and ${extractedRoles.length} target role${extractedRoles.length === 1 ? '' : 's'}.${warnNote}`;

    // Persist immediately so Jobs, Resume Studio, and Apply Kits stay in sync without stale defaults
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
      await applyParsedResume(data.parsed, data.diagnostics, data.engine);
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
      await applyParsedResume(data.parsed, data.diagnostics, data.engine);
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
          careersUrl: newUrl.trim(),
          companyName: newCompany.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setNotice({ ok: false, text: data?.error || 'Could not inspect that URL.' });
        return;
      }
      setProbePreview(data);
      if (!newCompany.trim() && data.companyName) {
        setNewCompany(data.companyName);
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
          careersUrl: probePreview?.careersUrl || newUrl.trim(),
          companyName: newCompany.trim() || probePreview?.companyName || undefined,
          adapterType: probePreview?.adapterType,
          adapterConfig: probePreview?.adapterConfig,
          regionTag: newRegion,
          enabled: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || 'Could not save career source.');
      }
      setNewUrl('');
      setNewCompany('');
      setProbePreview(null);
      setNotice({ ok: true, text: `Saved ${data?.source?.companyName || 'company'} career page.` });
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
        companyName: src.companyName,
        careersUrl: src.careersUrl,
        adapterType: src.adapterType,
        adapterConfig: src.adapterConfig,
        regionTag: src.regionTag,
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
          id: src.id,
          careersUrl: src.careersUrl,
          companyName: src.companyName,
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        setNotice({
          ok: true,
          text: `${src.companyName}: found ${data.jobCount} live openings via ${data.adapterType}.`,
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
        setNotice({
          ok: true,
          text: `Added ${data.imported ?? 0} companies from starter pack.`,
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
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium h-8 px-4 shrink-0"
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
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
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
                <label className="px-3.5 py-2 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center gap-1.5 cursor-pointer">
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
                className="sm:col-span-9 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
              className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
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
                  className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                  className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                  className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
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
                className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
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
                className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TARGET ROLES & PAY */}
      {activeTab === 'targeting' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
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
                  className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md p-3 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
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
                    className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                      className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                      className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                      className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                      className="w-full bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(profile.open_to_relocation)}
                    onChange={(e) => {
                      setProfile({
                        ...profile,
                        open_to_relocation: e.target.checked,
                        relocation_preference: {
                          ...profile.relocation_preference,
                          willing: e.target.checked,
                        },
                      });
                      setHasUnsavedChanges(true);
                    }}
                    className="accent-emerald-600 rounded"
                  />
                  <span>Open to relocating outside my target cities</span>
                </label>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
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
                  className="text-left p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] hover:border-emerald-500 transition-colors cursor-pointer"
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
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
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
                className="sm:col-span-6 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder="Company name (auto-filled)"
                className="sm:col-span-3 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
              <select
                aria-label="Region tag"
                value={newRegion}
                onChange={(e) => setNewRegion(e.target.value)}
                className="sm:col-span-3 bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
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
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs h-8"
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
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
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
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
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
                    className="w-full px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] hover:border-emerald-500 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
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
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Tracked Company Career Pages ({sources.length})
              </span>
              {sourcesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />}
            </div>

            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131F] text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5">Company</th>
                  <th className="py-2.5 px-3">Detected Format</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Jobs</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {sources.map((src) => {
                  const href = safeExternalUrl(src.careersUrl);
                  return (
                    <tr
                      key={src.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/35 ${
                        !src.enabled ? 'opacity-60' : ''
                      }`}
                    >
                      <td className="py-3 px-5">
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
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {src.adapterType}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`text-xs ${
                            !src.enabled
                              ? 'text-slate-400'
                              : src.lastStatus === 'ok'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : src.lastStatus === 'error'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {!src.enabled
                            ? 'Paused'
                            : src.lastStatus === 'ok'
                            ? 'Verified'
                            : src.lastStatus === 'error'
                            ? 'Check failed'
                            : 'Ready'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {src.lastJobCount}
                      </td>
                      <td className="py-3 px-5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => testExistingSource(src)}
                            disabled={testingSourceId === src.id}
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
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 cursor-pointer"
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
    </div>
  );
}
