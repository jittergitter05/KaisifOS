# KaisifOS — Direct Career-Page Job Finder & Application Workspace

An open-source, self-hosted job matcher and application workspace that pulls roles directly from **official company career pages**, scores every opening against a calibrated **100-point 4-Pillar Rubric** powered exclusively by **OpenRouter's Free-Only Dynamic Model Pool**, generates metric-grounded **Apply Kits** (tailored resume bullets, cover notes, screening Q&As, and outreach drafts), and tracks applications end-to-end in **Neon PostgreSQL**.

---

## Core Architecture

### 1. OpenRouter Free-Only Dynamic AI Engine (`lib/openrouter-free.js` & `lib/llm.ts`)
- **Zero Paid Model Guarantee**: Fetches OpenRouter's live `/api/v1/models` catalogue, strictly filters to models with `$0` prompt & completion pricing (or `:free` / `openrouter/free`), and rejects any paid model ID.
- **Automatic Rotation & Cooldown**: Automatically rotates to the next healthy free model in the catalogue whenever a free model returns `429`, `5xx`, timeout, or malformed JSON, with per-model cooldown memory and `openrouter/free` as the router fallback.
- **Offline Deterministic Safety Net**: When `OPENROUTER_API_KEY` is unset or all upstream free endpoints are temporarily unavailable, KaisifOS falls back to its built-in 4-Pillar Rubric (`Role /40`, `Skill /30`, `Seniority /15`, `Pay & Location /15`) and marks rows for automatic AI upgrade on the next scan.

### 2. Updatable Direct Company Career Page Engine (`lib/career-sources.ts`)
- **UI-Editable Sources (`Profile → Career Sources`)**: Add, test-probe, pause, or remove any company career page URL directly in the browser — persisted in Neon PostgreSQL (`kaisifos_sources`) with starter packs (*Hyderabad Tech & SaaS*, *Bengaluru & India Startups*, *Global Remote Friendly*).
- **Auto-Detecting Adapters**: Automatically resolves Greenhouse, Lever, Ashby, Workday CXS, Workable, SmartRecruiters, Recruitee, Keka/Darwinbox, `Schema.org JobPosting` JSON-LD, `__NEXT_DATA__`, `/sitemap.xml` job discovery, and semantic career anchors with strict SSRF protection.
- **3rd-Party Job Boards Off by Default**: Public job aggregators (RemoteOK, Remotive, Himalayas, Arbeitnow, TheMuse, JSearch, FreeHire, Internshala) are disabled by default and can be toggled on explicitly in **Settings**.

### 3. Simplified 3-Workspace Console
- **Jobs (`/admin/tracker`)**: Unified workspace with **To Review**, **Pipeline** (Table + Board + CSV export), **Follow-Ups**, **+ Add Job** modal (URL/JD or alert email), one-click **Scan Career Pages**, and a 3-tab **Job Drawer** (*Overview*, unified *Apply Kit* with Markdown copy & Print PDF, *Outreach & Follow-Up*).
- **Profile (`/admin/profile`)**: 3 guided tabs — *1. Resume & Proof*, *2. Target Roles & Pay*, and *3. Career Sources*.
- **Settings (`/admin/settings`)**: Plain-English status cards with live *Test Free AI Pool* probe, one-click *Import from Google Sheets* migration into Neon Postgres, and a collapsed *Developer & Automation Setup* section.

---

## Environment Variables

| Variable | Purpose | Required? | Fallback |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | Neon PostgreSQL connection string (primary store) | Recommended | Google Sheets or local runtime JSON |
| `OPENROUTER_API_KEY` | OpenRouter Free-Only Dynamic Model Engine | Recommended | Offline 4-Pillar Deterministic Rubric |
| `ADMIN_USER` | Private console username | Production | Open local operator mode if unset |
| `ADMIN_PASS` | Private console password | Production | Open local operator mode if unset |
| `APP_URL` | Canonical production URL & OpenRouter Referer | Production | Defaults to `https://kaisifos.local` |
| `INGEST_WEBHOOK_SECRET` | Bearer secret for Gmail alert forwarding | Optional | Same-origin browser session only |
| `GOOGLE_SHEET_ID` | Optional Google Sheets mirror / import source | Optional | Neon PostgreSQL primary store |
| `GOOGLE_SERVICE_KEY_BASE64` | Google Cloud Service Account JSON/Base64 | Optional | Neon PostgreSQL primary store |
| `DISCORD_WEBHOOK_URL` | Optional daily match digest alerts | Optional | In-app Jobs workspace |
| `RAPIDAPI_KEY` | Optional JSearch aggregator (when 3rd-party feeds enabled) | Optional | Direct career pages only |
| `FREEHIRE_API_URL` | Optional self-hosted FreeHire bridge | Optional | Built-in direct career page adapters |

---

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Verify locally with `npm test && npm run typecheck && npm run check-env`.

---

## Credits

- **Creator**: Shaik Kaisif Basha
- **Direct-ATS Inspiration**: [`strelov1/freehire`](https://github.com/strelov1/freehire) for zero-cost public Direct-ATS JSON patterns.