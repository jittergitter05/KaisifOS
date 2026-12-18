import type { CandidateProfile } from './profile-presets';

export interface AutofillFieldItem {
  key: string;
  label: string;
  value: string;
  group: 'identity' | 'links' | 'compensation' | 'meta';
  missing: boolean;
}

export interface AutofillReadiness {
  readyCount: number;
  totalCount: number;
  pct: number;
  missingLabels: string[];
}

export function buildAutofillFields(profile: Partial<CandidateProfile> | null | undefined): AutofillFieldItem[] {
  const p = profile || {};
  const fields: Array<{ key: string; label: string; value: string; group: AutofillFieldItem['group']; required?: boolean }> = [
    { key: 'first_name', label: 'First Name', value: String(p.first_name || '').trim(), group: 'identity', required: true },
    { key: 'last_name', label: 'Last Name', value: String(p.last_name || '').trim(), group: 'identity', required: true },
    { key: 'email', label: 'Email', value: String(p.email || '').trim(), group: 'identity', required: true },
    { key: 'phone', label: 'Phone', value: String(p.phone || '').trim(), group: 'identity', required: true },
    { key: 'country', label: 'Country', value: String(p.country || '').trim(), group: 'identity', required: true },
    { key: 'current_city', label: 'Current City', value: String(p.current_city || '').trim(), group: 'identity', required: true },
    { key: 'linkedin_url', label: 'LinkedIn', value: String(p.linkedin_url || '').trim(), group: 'links', required: true },
    { key: 'portfolio', label: 'Portfolio', value: String(p.portfolio || '').trim(), group: 'links', required: true },
    { key: 'experience_years', label: 'Exp Years', value: String(p.experience_years ?? 0), group: 'compensation', required: true },
    { key: 'notice_period', label: 'Notice Period', value: String(p.notice_period || '').trim(), group: 'compensation', required: true },
    { key: 'current_company', label: 'Current Company', value: String(p.current_company || '').trim(), group: 'compensation' },
    { key: 'current_designation', label: 'Current Title', value: String(p.current_designation || '').trim(), group: 'compensation' },
    { key: 'current_ctc_lpa', label: 'Current CTC', value: String(p.current_ctc_lpa || '').trim(), group: 'compensation' },
    {
      key: 'expected_ctc',
      label: 'Expected CTC Floor',
      value: `₹${p.min_salary_lpa ?? 8} LPA / $${Number(p.min_salary_usd_annual ?? 30000).toLocaleString()} USD`,
      group: 'compensation',
      required: true,
    },
    { key: 'eeo_gender', label: 'EEO Gender', value: String(p.eeo_gender || '').trim(), group: 'meta' },
  ];

  return fields.map((f) => ({
    key: f.key,
    label: f.label,
    value: f.value,
    group: f.group,
    missing: Boolean(f.required && !f.value),
  }));
}

export function formatAutofillPacket(profile: Partial<CandidateProfile> | null | undefined): string {
  const fields = buildAutofillFields(profile);
  const lines = fields
    .filter((f) => f.value || f.missing)
    .map((f) => `${f.label}: ${f.value || '(missing — set in Profile)'}`);

  const history = Array.isArray(profile?.work_history) ? profile.work_history : [];
  if (history.length > 0) {
    lines.push('');
    lines.push('Work History:');
    for (const w of history) {
      const span = `${w.start || '?'}${w.current ? ' – Present' : w.end ? ` – ${w.end}` : ''}`;
      lines.push(`- ${w.title || 'Role'} @ ${w.company || 'Company'} (${span})`);
    }
  }
  return lines.join('\n');
}

export function computeAutofillReadiness(
  profile: Partial<CandidateProfile> | null | undefined,
  hasResumePdf = false
): AutofillReadiness {
  const coreKeys = new Set([
    'first_name',
    'last_name',
    'email',
    'phone',
    'country',
    'current_city',
    'linkedin_url',
    'portfolio',
    'notice_period',
  ]);
  const fields = buildAutofillFields(profile).filter((f) => coreKeys.has(f.key));
  const missingLabels = fields.filter((f) => !f.value).map((f) => f.label);
  if (!hasResumePdf) missingLabels.push('Resume PDF');
  const totalCount = fields.length + 1;
  const readyCount = totalCount - missingLabels.length;
  return {
    readyCount,
    totalCount,
    pct: Math.round((readyCount / Math.max(1, totalCount)) * 100),
    missingLabels,
  };
}
