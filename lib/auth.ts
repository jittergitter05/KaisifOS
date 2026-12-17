export const DEFAULT_OPERATOR_USER = 'operator';
export const AUTH_COOKIE_NAME = 'kaisifos_auth';
export const SECURE_AUTH_COOKIE_NAME = '__Host-kaisifos_auth';
export const LOCKED_COOKIE_NAME = 'kaisifos_locked';

const DEFAULT_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const MAX_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

export function isCustomAuthConfigured(): boolean {
  return Boolean(
    process.env.ADMIN_USER &&
      process.env.ADMIN_USER.trim() !== '' &&
      process.env.ADMIN_PASS &&
      process.env.ADMIN_PASS.trim() !== ''
  );
}

/**
 * Returns true when an operator configured only one of ADMIN_USER or ADMIN_PASS.
 * In this misconfigured state, authentication MUST fail closed instead of falling back to open mode.
 */
export function hasPartialAuthConfig(): boolean {
  const hasUser = Boolean(process.env.ADMIN_USER && process.env.ADMIN_USER.trim() !== '');
  const hasPass = Boolean(process.env.ADMIN_PASS && process.env.ADMIN_PASS.trim() !== '');
  return hasUser !== hasPass;
}

/**
 * Fails closed everywhere except when explicitly opted into open local dev via ALLOW_DEV_OPEN_ACCESS=1.
 */
export function isLocalOpenAccessEnabled(): boolean {
  if (isCustomAuthConfigured() || hasPartialAuthConfig()) return false;
  return (
    process.env.ALLOW_DEV_OPEN_ACCESS === '1' &&
    process.env.NODE_ENV !== 'production'
  );
}

export function readAuthTokenFromCookies(store: {
  get(name: string): { value: string } | undefined;
}): string | undefined {
  return store.get(SECURE_AUTH_COOKIE_NAME)?.value ?? store.get(AUTH_COOKIE_NAME)?.value;
}

function getEphemeralDevSecret(): string {
  const g = globalThis as unknown as { __kaisifosEphemeralSecret?: string };
  if (!g.__kaisifosEphemeralSecret) {
    g.__kaisifosEphemeralSecret = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  }
  return g.__kaisifosEphemeralSecret;
}

function getSigningMaterial(): { subject: string; secret: string } | null {
  if (hasPartialAuthConfig()) return null;

  const explicitSessionSecret = (process.env.SESSION_SECRET || '').trim();
  const adminUser = (process.env.ADMIN_USER || '').trim();
  const adminPass = (process.env.ADMIN_PASS || '').trim();

  if (adminUser && adminPass) {
    return {
      subject: adminUser,
      secret: explicitSessionSecret || `${adminUser}\n${adminPass}`,
    };
  }

  if (explicitSessionSecret) {
    return {
      subject: DEFAULT_OPERATOR_USER,
      secret: explicitSessionSecret,
    };
  }

  if (isLocalOpenAccessEnabled()) {
    return {
      subject: DEFAULT_OPERATOR_USER,
      secret: getEphemeralDevSecret(),
    };
  }

  return null;
}

/**
 * Constant-time string comparison to prevent timing side-channel attacks on HMAC tokens
 * and credential verification in Edge and Node runtimes.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

async function computeHmacHex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Creates an expiring HMAC-SHA256 session token (`v2.<iat>.<exp>.<sig>`) using SESSION_SECRET
 * or configured ADMIN_USER/ADMIN_PASS. Compatible with Edge Runtime and Node.
 */
export async function signToken(
  subjectOrTtl?: string | number,
  maybeTtlSeconds?: number
): Promise<string> {
  const material = getSigningMaterial();
  if (!material) {
    throw new Error(
      'Cannot sign session token without ADMIN_USER + ADMIN_PASS or SESSION_SECRET configured.'
    );
  }

  const rawTtl =
    typeof subjectOrTtl === 'number'
      ? subjectOrTtl
      : typeof maybeTtlSeconds === 'number'
      ? maybeTtlSeconds
      : DEFAULT_TOKEN_TTL_SECONDS;
  const ttlSeconds = Math.max(1, Math.min(MAX_TOKEN_TTL_SECONDS, Math.floor(rawTtl)));
  const subject =
    typeof subjectOrTtl === 'string' && subjectOrTtl.trim()
      ? subjectOrTtl.trim()
      : material.subject;

  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const payload = `${subject}|${iat}|${exp}`;
  const sig = await computeHmacHex(material.secret, payload);
  return `v2.${iat}.${exp}.${sig}`;
}

/**
 * Verifies an expiring v2 HMAC token (`v2.<iat>.<exp>.<sig>`) using constant-time comparison.
 */
export async function verifyToken(token: string | undefined): Promise<boolean> {
  if (!token || hasPartialAuthConfig()) return false;
  const material = getSigningMaterial();
  if (!material) return false;

  const parts = String(token).split('.');
  if (parts.length !== 4 || parts[0] !== 'v2') return false;

  const iat = Number(parts[1]);
  const exp = Number(parts[2]);
  const sig = parts[3];
  if (!Number.isInteger(iat) || !Number.isInteger(exp) || !sig) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (exp < nowSec || iat > nowSec + 60 || exp - iat > MAX_TOKEN_TTL_SECONDS + 5) {
    return false;
  }

  const payload = `${material.subject}|${iat}|${exp}`;
  const expectedSig = await computeHmacHex(material.secret, payload);
  return constantTimeEqual(sig, expectedSig);
}

/**
 * Checks whether a request is authorized.
 * - Fails closed when misconfigured or when no auth env vars are set in production.
 * - Open local bypass requires ALLOW_DEV_OPEN_ACCESS=1 outside production and unlocked session.
 */
export async function isAuthorizedRequest(
  authCookieValue: string | undefined,
  lockedCookieValue?: string | undefined
): Promise<boolean> {
  if (hasPartialAuthConfig()) {
    return false;
  }
  if (await verifyToken(authCookieValue)) {
    return true;
  }
  if (isLocalOpenAccessEnabled() && lockedCookieValue !== '1') {
    return true;
  }
  return false;
}

/**
 * Verifies that a cookie-authenticated mutating browser request originates from the same host.
 * Supports reverse proxies (Cloud Run / nginx / Vercel) via X-Forwarded-Host as well as Host,
 * protecting mutating endpoints even when cookies use SameSite=None inside embedded HTTPS iframes.
 */
export function isSameOriginRequest(headers: Headers): boolean {
  const secFetchSite = (headers.get('sec-fetch-site') || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const allowedHosts = new Set<string>();
  const rawHost = (headers.get('host') || '').trim().toLowerCase();
  if (rawHost) allowedHosts.add(rawHost);

  const rawForwardedHost = (headers.get('x-forwarded-host') || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (rawForwardedHost) allowedHosts.add(rawForwardedHost);

  const origin = headers.get('origin');
  if (origin && origin !== 'null') {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return allowedHosts.size > 0 && allowedHosts.has(originHost);
    } catch {
      return false;
    }
  }
  if (origin === 'null') {
    return false;
  }

  const referer = headers.get('referer');
  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      return allowedHosts.size > 0 && allowedHosts.has(refererHost);
    } catch {
      return false;
    }
  }

  return secFetchSite === 'same-origin' || secFetchSite === 'none' || !secFetchSite;
}

/**
 * Resolves secure & SameSite cookie attributes based on actual request transport & iframe context.
 * Prevents login loops on local `next start` (http://localhost) AND embedded HTTPS iframes (Cloud Run).
 */
export function getCookieSecurityOptions(headers: Headers, requestUrl?: string) {
  const forwardedProto = (headers.get('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
  const isHttps =
    forwardedProto === 'https' ||
    (typeof requestUrl === 'string' && requestUrl.startsWith('https://'));
  const secFetchDest = (headers.get('sec-fetch-dest') || '').toLowerCase();
  const isEmbeddedIframe = secFetchDest === 'iframe';

  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: (isHttps && isEmbeddedIframe ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
  };
}
