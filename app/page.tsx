import Link from 'next/link';
import FadeIn from '@/components/FadeIn';
import { getCandidateProfileAsync, resolveCandidateGeoScope, sanitizeProofMetrics } from '@/lib/profile';
import { isTemplateProfile } from '@/lib/env-status';
import { isNeonPostgresConfigured } from '@/lib/sheets';
import { listCareerSources } from '@/lib/career-sources';
import { siteConfig } from '@/config/site';
import InteractiveEvaluator from '@/components/InteractiveEvaluator';
import ThemeToggle from '@/components/ThemeToggle';
import { ArrowRight, ArrowUpRight } from 'lucide-react';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function Home() {
  const [profile, sources] = await Promise.all([
    getCandidateProfileAsync(),
    listCareerSources(),
  ]);

  const brandName = profile.system_name || siteConfig.name;
  const activeSourceCount = sources.filter((s) => s.enabled).length;
  const isLiveInstance = !isTemplateProfile(profile) && isNeonPostgresConfigured();
  const hasPortfolio =
    typeof profile.portfolio === 'string' &&
    /^https?:\/\//i.test(profile.portfolio) &&
    !profile.portfolio.includes('your-portfolio.com');

  // Strict public privacy boundary: never pass email, private webhooks, or internal ATS configs to public props
  const publicOwnerName = profile.name;
  const publicMetrics = sanitizeProofMetrics(profile.key_metrics).slice(0, 6);
  const publicSkills = profile.skills.slice(0, 12);
  const publicRoles = profile.target_roles;
  const geoScope = resolveCandidateGeoScope(profile);
  const geoScopeLabel =
    geoScope === 'target_cities_only'
      ? 'Target cities only'
      : geoScope === 'target_cities_and_india_remote'
      ? 'Target cities + India Remote only'
      : geoScope === 'relocate_india'
      ? 'Open to India relocation'
      : 'Open to global relocation / remote';
  const publicPortfolio = hasPortfolio ? profile.portfolio : '';

  return (
    <div className="flex flex-col flex-1 w-full bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-md focus:bg-[var(--text-primary)] focus:text-[var(--bg-canvas)] focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-6 px-6 lg:px-10 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[var(--bg-canvas)]/95 backdrop-blur-md">
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          <Link
            href="/"
            className="text-base font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            {brandName}
          </Link>
          <span
            title={
              isLiveInstance
                ? 'Connected to a configured personal database & profile'
                : 'Starter template defaults — fork and configure your own Neon DB & OpenRouter key'
            }
            className={`hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap shrink-0 ${
              isLiveInstance
                ? 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
            }`}
          >
            {isLiveInstance ? 'Live Workspace' : 'Template Demo'}
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-600 dark:text-slate-400">
          <a
            href="#checker"
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Match Checker
          </a>
          <a
            href="#how-it-works"
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            How It Works
          </a>
          <a
            href="#proof"
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Profile Proof
          </a>
          {hasPortfolio && (
            <a
              href={publicPortfolio}
              target="_blank"
              rel="noreferrer"
              className="hover:text-slate-900 dark:hover:text-white transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              Portfolio <ArrowUpRight className="h-3 w-3" />
            </a>
          )}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <ThemeToggle />
          <Link
            href="/admin/tracker"
            prefetch={false}
            className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 dark:text-[#0B0F17] dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Open Workspace
          </Link>
        </div>
      </header>

      <main id="main-content" className="flex-1 w-full max-w-[1200px] mx-auto px-6 lg:px-10 py-10 lg:py-14 space-y-16">
        {/* Hero */}
        <FadeIn>
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-8 flex flex-col justify-between bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-8 lg:p-10">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-900 dark:text-white">
                    {publicOwnerName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{profile.experience_level}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {profile.target_cities && profile.target_cities.length > 0
                      ? profile.target_cities.join(', ')
                      : 'Remote'}
                  </span>
                </div>

                <h1
                  className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white leading-[1.14]"
                  style={{ textWrap: 'balance' }}
                >
                  Track real company career pages. Apply to roles that actually fit.
                </h1>

                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-[68ch]">
                  {brandName} watches official company career pages, checks each opening against
                  your resume and location preferences, and drafts proof-backed outreach so you
                  spend time only on high-fit roles.
                </p>
              </div>

              <div className="pt-6 mt-8 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href="#checker"
                    className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 dark:text-[#0B0F17] dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    Try Job Match Checker <ArrowRight className="h-3.5 w-3.5" />
                  </a>
                  <Link
                    href="/admin/tracker"
                    prefetch={false}
                    className="px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-[var(--bg-canvas)] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    Sign In to Workspace
                  </Link>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {activeSourceCount} Career Sources · Free AI Models Only
                </div>
              </div>
            </div>

            {/* Clean Public Candidate Snapshot (No sensitive stats or broken controls) */}
            <div className="lg:col-span-4 flex flex-col justify-between bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 lg:p-7">
              <div className="space-y-4">
                <div className="pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                    Active Search Profile
                  </h2>
                  <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {publicRoles.length} Roles
                  </span>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 mb-1">Target Roles</div>
                    <div className="text-slate-800 dark:text-slate-200 leading-relaxed">
                      {publicRoles.join(' · ')}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 mb-1">Core Skills</div>
                    <div className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      {publicSkills.length > 0
                        ? publicSkills.slice(0, 8).join(' · ')
                        : 'Upload your resume in Profile to extract your core skills.'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 mb-1">Location Focus</div>
                    <div className="text-slate-800 dark:text-slate-200">
                      {profile.target_cities && profile.target_cities.length > 0
                        ? profile.target_cities.join(', ')
                        : 'Remote'}
                      {' · '}
                      {geoScopeLabel}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 mt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Direct career pages first</span>
                {hasPortfolio ? (
                  <a
                    href={publicPortfolio}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                  >
                    Portfolio <ArrowUpRight className="h-3 w-3" />
                  </a>
                ) : (
                  <Link
                    href="/admin/profile"
                    prefetch={false}
                    className="font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    Edit Profile
                  </Link>
                )}
              </div>
            </div>
          </section>
        </FadeIn>

        {/* Interactive Job Match Checker */}
        <section id="checker" className="space-y-4 scroll-mt-24">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Job Match Checker
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Paste a job link or description to see how well it fits and generate a tailored note.
            </p>
          </div>

          <InteractiveEvaluator
            ownerName={publicOwnerName}
            ownerMetrics={publicMetrics}
            ownerSkills={publicSkills}
            ownerRoles={publicRoles}
            ownerCities={profile.target_cities || []}
            ownerPortfolio={publicPortfolio}
          />
        </section>

        {/* 3-Step Plain-English Explainer */}
        <section id="how-it-works" className="space-y-4 scroll-mt-24">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              How It Works
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Built for clarity — three simple steps from discovery to recruiter reply.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {siteConfig.features.map((item) => (
              <div
                key={item.step}
                className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-2.5"
              >
                <div className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {item.step}
                </div>
                <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  {item.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Verified Proof Points */}
        <section id="proof" className="space-y-4 scroll-mt-24">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Verified Candidate Proof
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every outreach draft and resume bullet is grounded strictly in these outcomes.
            </p>
          </div>

          <div className="bg-white dark:bg-[var(--bg-card)] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {publicMetrics.length > 0 ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {publicMetrics.map((metric: string, idx: number) => (
                  <div key={idx} className="px-6 py-3.5 flex items-baseline gap-4 text-xs">
                    <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                      0{idx + 1}
                    </span>
                    <span className="text-slate-800 dark:text-slate-200 leading-relaxed max-w-[74ch]">
                      {metric}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-6 py-5 flex items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  No verified proof metrics saved yet. Upload your resume to extract your real quantified achievements.
                </span>
                <Link
                  href="/admin/profile"
                  prefetch={false}
                  className="font-medium text-emerald-600 dark:text-emerald-400 hover:underline shrink-0"
                >
                  Upload Resume
                </Link>
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 py-5 px-6 lg:px-10 mt-auto bg-white dark:bg-[var(--bg-canvas)]">
        <div className="max-w-[1200px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <p className="text-slate-700 dark:text-slate-300">
            Built by {siteConfig.author}
          </p>
          <p>
            Open-source job tracker ·{' '}
            <a
              href={siteConfig.githubRepo}
              target="_blank"
              rel="noreferrer"
              className="text-slate-700 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 underline underline-offset-2"
            >
              GitHub
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
