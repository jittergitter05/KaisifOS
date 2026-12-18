# Forking & Configuration Guide — Template vs. Live Instance

KaisifOS is intentionally split into **two clean layers** so anyone can fork the repository safely without leaking personal data or fighting hardcoded defaults.

## 1. Template Layer (Committed to Git — Customize Once)

These files hold **zero personal secrets** and define what a fresh fork looks like before connecting a database:

| File | Purpose | What You Change |
| :--- | :--- | :--- |
| [`config/site.ts`](../config/site.ts) | App branding & links | `name`, `author`, `tagline`, `description`, `githubRepo`, workflow display schedules |
| [`data/profile.example.json`](../data/profile.example.json) | Safe starter profile schema | Fallback placeholder roles, cities, pay floor, and starter ATS boards (loaded only when no Neon profile exists) |
| [`data/jobs-store.example.json`](../data/jobs-store.example.json) | Empty starter jobs store | Leave empty — real jobs live in Neon Postgres |
| [`.env.example`](../.env.example) | Required & optional env vars | Copy to `.env` locally, and set in **Vercel** + **GitHub Actions Secrets** |

> Personal runtime files (`data/profile.json`, `data/jobs-store.json`, `.env`) are **gitignored** so your email, phone, resume, and applications are never pushed to a public fork.

---

## 2. Live Runtime Layer (Private Database — Managed in the UI)

Once deployed and connected to **Neon PostgreSQL (free tier)**, all live personalization lives in database tables — no code edits or redeploys required:

| Table | What Lives Here | Managed In |
| :--- | :--- | :--- |
| `kaisifos_profile` | Target roles, cities, geo scope, proof metrics, skills, autofill details, work history | `/admin/profile` |
| `kaisifos_resume_files` | Your original downloadable PDF resume (≤ 2 MB, auth-gated) | `/admin/profile` |
| `kaisifos_resumes` | Resume Studio versions, normalized text, and forensic audits | `/admin/resume` |
| `kaisifos_sources` | Company career page URLs, ATS adapters, health status, paused state | `/admin/profile` → Career Sources |
| `kaisifos_jobs` | Discovered roles, full-JD clauses, Apply Kits, drafts, stages, follow-up dates | `/admin/tracker` |
| `kaisifos_scout_runs` | Telemetry for scheduled & manual career scans | `/admin/settings` |
| `kaisifos_rate_limits` | Durable cross-instance rate limiting buckets | Automatic |

---

## 3. Fresh Fork vs. Configured Live Instance

| Aspect | Fresh Fork (`Template / Fork Mode`) | Live Instance (`Configured Live Workspace`) |
| :--- | :--- | :--- |
| **Landing Badge (`/`)** | `Template Demo` | `Live Workspace` |
| **Settings Mode Card** | Shows `X of 5` core layers missing + copyable `.env.example` checklist | Shows `5 of 5` green + active Neon/AI/Source telemetry |
| **Sign-In (`/login`)** | Fails closed in production until `ADMIN_USER` + `ADMIN_PASS` are set | Expiring HMAC-signed session cookies (`SESSION_SECRET` optional) |
| **AI Scoring** | Offline deterministic 4-pillar rubric (zero errors) | Live OpenRouter `$0` free-only model rotation + per-model health telemetry |
| **Job Sources** | Starter ATS list from `data/profile.example.json` | Custom Neon-stored sources + automated dead-link sweeps |

---

## 4. 5-Minute Fork Setup

1. **Fork & Deploy** this repo to **Vercel** (Next.js auto-detected).
2. **Create a free Neon Postgres DB** and copy `DATABASE_URL` into **Vercel Environment Variables** and **GitHub Actions Secrets**.
3. **Create a free OpenRouter API key** and add `OPENROUTER_API_KEY` to **Vercel** and **GitHub Actions Secrets**.
4. **Set Auth Secrets in Vercel:** `ADMIN_USER`, `ADMIN_PASS`, `SESSION_SECRET` (random 32+ char string), and `APP_URL` (`https://your-app.vercel.app`).
5. **Redeploy**, open `/login`, sign in, upload your resume in **Profile → Tab 1** (and save your PDF in **Autofill Details**), pick your **Location Scope** and **Career Sources**, and run **Settings → Instance Check** to confirm `Configured Live Workspace`.
6. *(Optional)* Add `DISCORD_WEBHOOK_URL` and `INGEST_WEBHOOK_SECRET` for daily Discord digests and Gmail alert/reply syncing.
