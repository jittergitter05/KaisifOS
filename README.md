# KaisifOS — Direct Career-Page Job Finder & Application Workspace

KaisifOS is a self-hosted, open-source job search workspace built to eliminate job-board noise and guesswork. Instead of scraping recycled third-party listings or paying for AI subscriptions, KaisifOS reads **official company career pages directly**, inspects the **full job description** to catch hidden location/salary/skill clauses, scores every match on a transparent **100-point rubric** using strictly **$0 OpenRouter free models**, and generates **proof-grounded Apply Kits** backed by your own **Neon PostgreSQL** database.

---

## How KaisifOS Is Different

Most job trackers are passive spreadsheets, and most "AI job tools" scrape stale aggregator listings, charge monthly subscriptions, or invent resume claims you cannot defend in an interview.

| Capability | Typical Job Boards & AI Wrappers | KaisifOS |
| :--- | :--- | :--- |
| **Job Sources** | Recycled LinkedIn / aggregator feeds full of ghost jobs and reposts | **Direct official company career pages** (Greenhouse, Lever, Ashby, Workday, Workable, SmartRecruiters, Recruitee, Keka, Darwinbox, Schema.org, sitemaps) editable right in the UI |
| **Reading the Fine Print** | Trusts listing headers like `"Remote"` or `"Competitive"` | **Full-JD Clause Verification** reads the actual description body to extract true location, work mode, mismatch alerts (e.g. `"Remote"` header with `"3 days/week in Bengaluru"` in the body), verified pay/CTC, required years, work-auth rules, and expected skills |
| **AI Cost & Reliability** | Paid OpenAI/Anthropic bills or broken single-model free tiers | **Strictly `$0` OpenRouter Free-Only Dynamic Pool** — queries OpenRouter's live model catalogue, filters strictly to `$0` models, automatically rotates on rate-limits/errors, and falls back to an offline 4-Pillar Rubric if no key is set |
| **Resume & Outreach Quality** | Generic AI fluff that invents metrics and projects | **Resume Studio + Proof-Grounded Apply Kits** — forensic pre-apply resume audit, company-by-company readiness matrix, A/B version comparison, 100% free upskilling plan, and proof-grounded Apply Kits |
| **Ease of Use** | Cluttered multi-page dashboards full of jargon | **4 clean workspaces** (`Jobs`, `Resume Studio`, `Profile`, `Settings`), plain-English labels, and live step-by-step progress screens during every PDF upload, career scan, JD re-verification, and Apply Kit build |
| **Data Ownership** | Vendor lock-in behind paid SaaS accounts | **100% yours** — runs on Vercel + Neon PostgreSQL free tiers, with one-click CSV export and CSV/JSON/Google Sheets history import |

---

## Everyday Workflow (No Technical Setup Needed Once Deployed)

Once your instance is live, everyday use takes four simple screens:

### 1. Audit & Perfect Your Resume (`/admin/resume`)
Before applying anywhere, upload your PDF, Google Drive link, or resume text into **Resume Studio**:
- **Tab 1 — Audit & Reality Check**: Evidence-backed overall readiness, ATS clarity, quantified bullet density, verbatim strengths vs. screening red flags, **Company-by-Company Readiness Matrix** showing what each tracked company in your pipeline will pinpoint, bullet-by-bullet XYZ rewrites, and likely hiring-manager trap questions.
- **Tab 2 — Keywords & Best Roles**: Career roles ranked strictly by verbatim proof (with typical India LPA & Remote USD ranges) plus missing high-demand keywords backed by your tracked JDs.
- **Tab 3 — Compare Resumes (A vs. B)**: Compare any two saved versions (or upload a rival resume inline) across score deltas, unique/shared keywords, role winners, and merge advice.
- **Tab 4 — Free Skill-Up Plan**: 100% free curated docs, courses, and weekend portfolio mini-projects mapped strictly to your exact missing skills.
- Click **Sync to Profile** anytime to make your strongest resume power all Career Page Scans and Apply Kits.

### 2. Set Up Your Profile & Career Sources (`/admin/profile`)
1. **Tab 1 — Resume & Proof**: Upload a PDF resume (supports Canva, Figma, Google Docs, and Word exports), paste a public Google Drive link, or paste plain text to populate your active profile fields. Review and click **Save Changes**.
2. **Tab 2 — Target Roles & Pay**: Set your target job titles, preferred cities, experience level, minimum INR LPA / USD remote pay, and relocation preference (or pick a 1-click Quick-Start Role Preset).
3. **Tab 3 — Career Sources**: Paste any company's official careers URL and click **Auto-Detect & Test** to verify KaisifOS can read its live openings, or add a 1-click starter pack (*Hyderabad Tech & SaaS*, *Bengaluru & India Startups*, *Global Remote Friendly*). Pause, re-test, or remove companies anytime.

### 3. Find, Verify, Review & Apply (`/admin/tracker`)
- **Scan Career Pages**: Click **Scan Career Pages** (or let the scheduled GitHub Action run automatically) to check your tracked companies, read full JDs, verify clauses, score matches, and deduplicate roles.
- **To Review**: Triage new matches sorted by fit score (`0–100`) with verified location, pay, expected skills, and any JD location mismatch warning visible up front. Click **Shortlist** or **Skip**.
- **Click any job to open the 3-Tab Job Drawer**:
  - **Overview**: Verified JD clauses (location, pay, experience, work-auth, matched vs. prep skills), one-click **Re-Verify JD** (live URL re-fetch or **Paste JD** fallback for login-walled listings & older imported history rows), why it fits, watch-outs, best resume hook, and direct LinkedIn people-search shortcuts.
  - **Apply Kit**: One-click tailored resume summary, proof-grounded bullets, cover note, and 3 STAR screening Q&As — with **Copy Markdown** and **Print PDF**.
  - **Outreach & Follow-Up**: Editable LinkedIn DM, cold email, and Day-5 follow-up nudge with sent counter.
- **Pipeline & Follow-Ups**: Switch between **Table** and **Board** views, search across roles/companies/cities/salaries/skills, export CSV anytime, and track applications that are due for a 5-day follow-up or have a recruiter reply.
- **+ Add Job / 1-Click Clipper (`/admin/clip`)**: Paste any job link, JD text, or Naukri/LinkedIn alert email — or install the 1-click browser bookmarklet from **Settings** to clip jobs straight from any browser tab.
- **Instant Match Checker (`/#checker`)**: Test any public job URL or pasted JD right on the home page before saving it to your workspace.

### 4. Monitor Health & Transfer History (`/admin/settings`)
- **AI Model Pool (Free Only)**: Click **Test Free AI Pool** to run a live check on OpenRouter's `$0` catalogue and rotation latency.
- **Database Storage & History Transfer**: See your live Neon PostgreSQL totals, sync older records from Google Sheets, or click **Upload History CSV** to transfer previous job searches (CSV or JSON) with automatic deduplication.
- **Company Career Scanner**: Jump directly to your Career Sources tab or optionally toggle 3rd-party remote boards ON/OFF (off by default).
- **Developer & Automation Setup (collapsed)**: Copy the 1-Click Browser Bookmarklet, optional Gmail Apps Script forwarder, and inspect configured environment variables.

---

## Quick Start (Local Development)

KaisifOS uses **Bun** (with `bun.lock` committed for fast, deterministic installs in local dev and GitHub Actions) and works with Node.js 20+ as well.

```bash
# 1. Install dependencies
bun install --frozen-lockfile

# 2. Configure environment variables
cp .env.example .env

# 3. Start local dev server (http://localhost:3000)
bun run dev
```

### Verification Commands

```bash
bun run test        # Runs full unit, JD clause verification & 16-persona security/workflow suite
bun run typecheck   # Strict TypeScript validation
bun run lint        # Next.js ESLint check
bun run check-env   # Verifies required & optional environment variables
bun run build       # Production Next.js build
```

---

## Environment Variables & Deployment Checklist

> **Important (Vercel vs. GitHub Actions):**
> Environment variables set only in **GitHub Actions Secrets** power scheduled background scans (`.github/workflows/job-scout.yml`). To power **live in-app AI features** (Apply Kits, PDF resume structuring, homepage Match Checker, and live Career Scans in the browser), also add `OPENROUTER_API_KEY` and `DATABASE_URL` in **Vercel → Project Settings → Environment Variables** and redeploy.

| Variable | Purpose | Required? | Fallback |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | Neon PostgreSQL connection string (primary persistent store) | **Recommended** | Google Sheets or local runtime JSON |
| `OPENROUTER_API_KEY` | OpenRouter Free-Only Dynamic Model Engine (`$0` models only) | **Recommended** | Offline 4-Pillar Deterministic Rubric |
| `ADMIN_USER` | Private workspace username | Production | Fails closed in production if unset |
| `ADMIN_PASS` | Private workspace password | Production | Fails closed in production if unset |
| `SESSION_SECRET` | Optional dedicated HMAC cookie signing secret | Recommended | Derived from `ADMIN_PASS` |
| `APP_URL` | Canonical production URL & OpenRouter Referer | Production | `https://kaisifos.local` |

> **Forking this repo?** Read [`docs/FORK_AND_CONFIG_GUIDE.md`](docs/FORK_AND_CONFIG_GUIDE.md) for the exact split between committed template files (`config/site.ts`, `data/profile.example.json`) and private runtime state in Neon PostgreSQL.
| `INGEST_WEBHOOK_SECRET` | Bearer secret for Gmail job-alert / reply forwarding | Optional | Same-origin browser session only |
| `GOOGLE_SHEET_ID` | Optional Google Sheets mirror / history import source | Optional | Neon PostgreSQL primary store |
| `GOOGLE_SERVICE_KEY_BASE64` | Google Cloud Service Account JSON/Base64 | Optional | Neon PostgreSQL primary store |
| `DISCORD_WEBHOOK_URL` | Optional daily match digest alerts | Optional | In-app Jobs workspace |
| `RAPIDAPI_KEY` | Optional JSearch aggregator (only when 3rd-party feeds enabled) | Optional | Direct company career pages only |
| `FREEHIRE_API_URL` | Optional self-hosted FreeHire bridge | Optional | Built-in direct career page adapters |

---

## Automated GitHub Actions

- **`.github/workflows/job-scout.yml`**: Runs twice daily on Bun (`bun install --frozen-lockfile`), scans your enabled company career pages from Neon PostgreSQL (`kaisifos_sources`), fetches & verifies full JD clauses, scores openings via the `$0` OpenRouter pool, and commits matches into Neon.
- **`.github/workflows/reply-tracker.yml`**: Optional scheduled Gmail reply sync that classifies recruiter responses and updates application stages automatically.

---

## Credits

- **Creator**: Shaik Kaisif Basha
- **Direct-ATS Inspiration**: [`strelov1/freehire`](https://github.com/strelov1/freehire) for zero-cost public Direct-ATS JSON patterns.