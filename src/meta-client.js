import { createHmac } from 'node:crypto';

// Meta error codes that mean "slow down / try again" rather than "your request is wrong".
const RETRYABLE_CODES = new Set([1, 2, 4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);

export class MetaApiError extends Error {
  constructor(message, { status = null, metaError = null, retryable = false } = {}) {
    super(message);
    this.name = 'MetaApiError';
    this.status = status;
    this.metaError = metaError;
    this.retryable = retryable;
  }

  toJSON() {
    const e = this.metaError || {};
    return {
      message: this.message,
      status: this.status,
      code: e.code ?? null,
      subcode: e.error_subcode ?? null,
      user_title: e.error_user_title ?? null,
      user_message: e.error_user_msg ?? null,
      fbtrace_id: e.fbtrace_id ?? null
    };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function encodeParams(params) {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue;
    out.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  return out;
}

export function createMetaClient({
  accessToken,
  appSecret = '',
  apiVersion = 'v24.0',
  timeoutMs = 30000,
  maxRetries = 3,
  fetchImpl = globalThis.fetch,
  baseDelayMs = 500
}) {
  const baseUrl = `https://graph.facebook.com/${apiVersion}`;
  const appsecretProof = accessToken && appSecret
    ? createHmac('sha256', appSecret).update(accessToken).digest('hex')
    : null;

  async function request(method, path, params = {}) {
    if (!accessToken) throw new MetaApiError('META_ACCESS_TOKEN is not configured on the server.');
    if (!path.startsWith('/')) throw new MetaApiError(`Invalid Graph API path: ${path}`);

    const url = new URL(`${baseUrl}${path}`);
    const encoded = encodeParams(params);
    if (appsecretProof) encoded.set('appsecret_proof', appsecretProof);

    let body;
    const headers = { Accept: 'application/json', Authorization: `Bearer ${accessToken}` };
    if (method === 'GET') {
      encoded.forEach((v, k) => url.searchParams.set(k, v));
    } else {
      body = encoded.toString();
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }

    let attempt = 0;
    for (;;) {
      let response;
      try {
        response = await fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        const error = new MetaApiError(
          timedOut ? `Meta API request timed out after ${timeoutMs}ms` : `Network error calling Meta API: ${err?.message || err}`,
          { retryable: true }
        );
        // Never retry a write that may already have been applied.
        if (method !== 'GET' || attempt >= maxRetries) throw error;
        attempt += 1;
        await sleep(baseDelayMs * 2 ** (attempt - 1));
        continue;
      }

      const json = await response.json().catch(() => ({}));
      if (response.ok && !json?.error) return json;

      const metaError = json?.error || null;
      const retryable = response.status >= 500 || RETRYABLE_CODES.has(metaError?.code) || metaError?.is_transient === true;
      const error = new MetaApiError(metaError?.message || `Meta API error ${response.status}`, {
        status: response.status,
        metaError,
        retryable
      });
      // Writes are retried only for throttling codes, where Meta guarantees nothing was applied.
      const throttled = RETRYABLE_CODES.has(metaError?.code);
      const canRetry = retryable && attempt < maxRetries && (method === 'GET' || throttled);
      if (!canRetry) throw error;
      attempt += 1;
      const retryAfter = Number(response.headers?.get?.('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : baseDelayMs * 2 ** (attempt - 1));
    }
  }

  return {
    get: (path, params) => request('GET', path, params),
    post: (path, params) => request('POST', path, params),
    delete: (path, params) => request('DELETE', path, params)
  };
}
