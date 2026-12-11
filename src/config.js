import { createHash } from 'node:crypto';

// Reads all runtime configuration from environment variables in one place.

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function normalizeAccountId(id) {
  const clean = String(id ?? '').trim();
  if (!clean) return clean;
  return clean.startsWith('act_') ? clean : `act_${clean}`;
}

function parseAccountList(value) {
  if (!value || value.trim() === '*') return null; // null = every account the token can see
  const list = value.split(/[|,\s]+/).map((s) => s.trim()).filter(Boolean).map(normalizeAccountId);
  return list.length ? list : null;
}

/**
 * MCP_API_KEYS: comma-separated list. Each entry is either
 *   <key>                         -> uses the global ALLOWED_AD_ACCOUNT_IDS
 *   <key>:act_111|act_222         -> restricted to those ad accounts
 *   <key>:*                       -> every account the Meta token can see
 */
export function parseApiKeys(value, globalAllowlist) {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const idx = entry.indexOf(':');
      if (idx === -1) return { key: entry, allowedAccounts: globalAllowlist };
      return { key: entry.slice(0, idx), allowedAccounts: parseAccountList(entry.slice(idx + 1)) };
    })
    .filter((k) => k.key.length > 0);
}

function resolvePublicUrl(env) {
  const raw = env.PUBLIC_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

function resolveSigningSecret(env, apiKeys) {
  if (env.OAUTH_SIGNING_SECRET) return env.OAUTH_SIGNING_SECRET;
  if (!apiKeys.length) return '';
  // Fallback: derived from the API keys, so it is identical on every serverless instance.
  // Changing MCP_API_KEYS then logs every OAuth client out, which is acceptable.
  return createHash('sha256').update(`oauth-signing:${apiKeys.map((k) => k.key).sort().join('\n')}`).digest('hex');
}

export function loadConfig(env = process.env) {
  const allowedAccounts = parseAccountList(env.ALLOWED_AD_ACCOUNT_IDS);
  const apiKeys = parseApiKeys(env.MCP_API_KEYS || env.MCP_API_KEY, allowedAccounts);
  const onVercel = env.VERCEL === '1';
  const publicUrl = resolvePublicUrl(env);
  const oauthSigningSecret = resolveSigningSecret(env, apiKeys);
  return {
    publicUrl,
    oauthSigningSecret,
    oauthEnabled: Boolean(publicUrl && oauthSigningSecret) && !bool(env.DISABLE_OAUTH, false),
    oauthSigningSecretIsDerived: !env.OAUTH_SIGNING_SECRET,
    // Legacy /mcp/<key> URLs put the secret in the URL. Off unless explicitly enabled.
    allowKeyInUrl: bool(env.ALLOW_KEY_IN_URL, false),
    onVercel,
    port: int(env.PORT, 3000),
    metaAccessToken: env.META_ACCESS_TOKEN || '',
    metaAppSecret: env.META_APP_SECRET || '',
    metaApiVersion: env.META_API_VERSION || 'v24.0',
    apiKeys,
    // Escape hatch for local development only. Never set this on a public deployment.
    allowNoAuth: bool(env.ALLOW_NO_AUTH, false),
    enableWrites: bool(env.ENABLE_WRITES, false),
    dryRun: bool(env.DRY_RUN, false),
    allowedAccounts,
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    requestTimeoutMs: int(env.META_TIMEOUT_MS, 30000),
    maxRetries: int(env.META_MAX_RETRIES, 3),
    // Vercel rejects request bodies above ~4.5 MB; base64 adds 33%, so ~3 MB of image fits.
    maxImageBytes: int(env.MAX_IMAGE_BYTES, onVercel ? 3 * 1024 * 1024 : 8 * 1024 * 1024),
    maxDownloadBytes: int(env.MAX_DOWNLOAD_BYTES, 30 * 1024 * 1024)
  };
}
