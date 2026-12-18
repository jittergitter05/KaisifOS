import dotenv from 'dotenv';
dotenv.config();

const subsystems = [
  {
    name: 'DATABASE_URL',
    subsystem: 'Neon Serverless Postgres (Primary Persistence & Career Sources)',
    required: false,
  },
  {
    name: 'DATABASE_URL_POOLED',
    subsystem: 'Neon Serverless Postgres Pooled Connection (Optional Override)',
    required: false,
  },
  {
    name: 'OPENROUTER_API_KEY',
    subsystem: 'OpenRouter Free-Only AI Catalogue & Auto-Fallback Engine',
    required: false,
  },
  {
    name: 'GOOGLE_SHEET_ID',
    subsystem: 'Google Sheets v4 Legacy Import / Mirror',
    required: false,
  },
  {
    name: 'GOOGLE_SERVICE_KEY_BASE64',
    subsystem: 'Google Cloud Service Account (Sheets Import)',
    required: false,
  },
  {
    name: 'DISCORD_WEBHOOK_URL',
    subsystem: 'Discord High-Fit Match & Reply Notifications',
    required: false,
  },
  {
    name: 'INGEST_WEBHOOK_SECRET',
    subsystem: 'Gmail Alert & Recruiter Reply Apps Script Webhook Secret',
    required: false,
  },
  {
    name: 'APP_URL',
    subsystem: 'Canonical App Origin (Discord links & OpenRouter Referer)',
    required: false,
  },
  {
    name: 'ADMIN_USER',
    subsystem: 'Console Username',
    required: true,
  },
  {
    name: 'ADMIN_PASS',
    subsystem: 'Console Password',
    required: true,
  },
];

console.log(`Checking KaisifOS environment configuration (${subsystems.length} variables)...`);

let fallbackCount = 0;

for (const item of subsystems) {
  const val = process.env[item.name];
  if (!val || val.trim() === '') {
    if (item.required) {
      console.warn(`[WARN] ${item.name} unset — ${item.subsystem} fails closed in production until configured.`);
      fallbackCount++;
    } else {
      console.log(`[INFO] ${item.name} unset — ${item.subsystem} skipped / fallback active.`);
    }
    continue;
  }
  console.log(`[OK] ${item.name} configured (${item.subsystem}).`);
}

if (!process.env.OPENROUTER_API_KEY || !process.env.OPENROUTER_API_KEY.trim()) {
  console.log('[INFO] OPENROUTER_API_KEY unset — offline deterministic scoring fallback is active.');
}

if (process.env.GOOGLE_SERVICE_KEY_BASE64) {
  try {
    const raw = process.env.GOOGLE_SERVICE_KEY_BASE64.trim();
    const jsonStr = raw.startsWith('{')
      ? raw
      : Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8');
    const creds = JSON.parse(jsonStr);
    if (!creds.client_email || !creds.private_key) {
      console.warn('[WARN] GOOGLE_SERVICE_KEY_BASE64 is valid JSON but missing client_email or private_key.');
    } else {
      console.log('[OK] GOOGLE_SERVICE_KEY_BASE64 decoded and verified.');
    }
  } catch (err) {
    console.warn('[WARN] GOOGLE_SERVICE_KEY_BASE64 decoding failed:', err.message);
  }
}

if (fallbackCount > 0) {
  console.log(`\nBuild proceeding with ${fallbackCount} optional/auth local fallbacks.`);
} else {
  console.log('\nAll core environment variables verified.');
}
