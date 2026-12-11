// A small, stateless OAuth 2.1 authorization server so MCP clients (claude.ai, ChatGPT, ...)
// can connect without putting a secret in the URL.
//
// Everything is a signed token (HMAC-SHA256), so it works on serverless hosts with no database:
//   client_id      = signed client registration (redirect URIs, name)
//   authorization code, access token, refresh token = signed, short-lived claims
// The person approves access once by typing one of the server's MCP API keys on the consent page.
// Tokens remember which key approved them: removing that key from MCP_API_KEYS revokes them.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { InvalidGrantError, InvalidTokenError, InvalidRequestError, InvalidClientMetadataError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { findApiKey } from './auth.js';

const ACCESS_TTL = 60 * 60; // 1 hour
const REFRESH_TTL = 30 * 24 * 60 * 60; // 30 days
const CODE_TTL = 120; // 2 minutes
const CONSENT_TTL = 10 * 60; // 10 minutes
const TOKEN_PREFIX = 'mat_'; // "meta ads token", lets /mcp tell OAuth tokens and API keys apart

const now = () => Math.floor(Date.now() / 1000);
const b64 = (buf) => Buffer.from(buf).toString('base64url');

export function keyFingerprint(key) {
  return createHash('sha256').update(`fp:${key}`).digest('base64url').slice(0, 22);
}

export function createSigner(secret) {
  const mac = (data) => createHmac('sha256', secret).update(data).digest();
  return {
    sign(payload) {
      const body = b64(JSON.stringify(payload));
      return `${body}.${b64(mac(body))}`;
    },
    verify(token, typ) {
      if (typeof token !== 'string') return null;
      const [body, sig] = token.split('.');
      if (!body || !sig) return null;
      const expected = mac(body);
      const given = Buffer.from(sig, 'base64url');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      let payload;
      try { payload = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
      if (payload.typ !== typ) return null;
      if (payload.exp && payload.exp < now()) return null;
      return payload;
    },
    mac: (data) => b64(mac(data))
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function consentPage({ clientName, redirectHost, request, error }) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to Meta Ads MCP</title>
<style>
body{font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:#f4f5f7;color:#1c1e21;margin:0;display:grid;place-items:center;min-height:100vh}
main{background:#fff;max-width:420px;width:calc(100% - 32px);padding:28px;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 12px}p{margin:0 0 16px;color:#444}code{background:#f0f1f3;padding:1px 5px;border-radius:4px}
label{display:block;font-weight:600;margin-bottom:6px}input[type=password]{width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccd0d5;border-radius:8px;font-size:15px}
.err{background:#fdecea;color:#a1251b;padding:10px;border-radius:8px;margin-bottom:16px}
.row{display:flex;gap:10px;margin-top:18px}button{flex:1;padding:11px;border-radius:8px;border:0;font-size:15px;cursor:pointer}
.ok{background:#1877f2;color:#fff}.no{background:#e4e6eb;color:#1c1e21}
</style></head><body><main>
<h1>Allow access to your Meta ads?</h1>
<p><strong>${escapeHtml(clientName)}</strong> wants to use this Meta Ads MCP server. It will be sent back to <code>${escapeHtml(redirectHost)}</code>.</p>
<p>Enter one of this server's MCP API keys to approve. The app gets the same access as that key.</p>
${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
<form method="post" action="/oauth/consent" autocomplete="off">
<input type="hidden" name="request" value="${escapeHtml(request)}">
<label for="key">MCP API key</label>
<input id="key" name="api_key" type="password" required autofocus>
<div class="row"><button class="no" name="decision" value="deny" formnovalidate>Deny</button><button class="ok" name="decision" value="approve">Allow</button></div>
</form></main></body></html>`;
}

function sendConsent(res, status, args) {
  res.status(status)
    .set('Content-Type', 'text/html; charset=utf-8')
    .set('Cache-Control', 'no-store')
    .set('X-Frame-Options', 'DENY')
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
    .set('Referrer-Policy', 'no-referrer')
    .send(consentPage(args));
}

function redirectWith(redirectUri, params) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
  return url.href;
}

export function createOAuth(config) {
  const signer = createSigner(config.oauthSigningSecret);
  const issuerUrl = new URL(config.publicUrl);
  const resourceUrl = new URL('/mcp', issuerUrl);
  const usedCodes = new Map(); // best-effort single use within one instance

  const keyByFingerprint = (fp) => config.apiKeys.find((k) => keyFingerprint(k.key) === fp) || null;

  const clientSecretFor = (clientId) => signer.mac(`client_secret:${clientId}`);

  function checkResource(resource) {
    if (!resource) return;
    const norm = (u) => `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
    if (norm(resource) !== norm(resourceUrl)) throw new InvalidRequestError(`Unknown resource ${resource.href}`);
  }

  function issueTokens(clientId, fp) {
    const t = now();
    return {
      access_token: TOKEN_PREFIX + signer.sign({ typ: 'access', cid: clientId, kf: fp, iat: t, exp: t + ACCESS_TTL }),
      token_type: 'bearer',
      expires_in: ACCESS_TTL,
      refresh_token: TOKEN_PREFIX + signer.sign({ typ: 'refresh', cid: clientId, kf: fp, iat: t, exp: t + REFRESH_TTL, n: b64(randomBytes(8)) })
    };
  }

  const clientsStore = {
    getClient(clientId) {
      const c = signer.verify(clientId, 'client');
      if (!c) return undefined;
      return {
        client_id: clientId,
        client_id_issued_at: c.iat,
        client_name: c.name,
        redirect_uris: c.ru,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: c.am,
        ...(c.am === 'none' ? {} : { client_secret: clientSecretFor(clientId), client_secret_expires_at: 0 })
      };
    },
    registerClient(client) {
      for (const uri of client.redirect_uris || []) {
        const u = new URL(uri);
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
          throw new InvalidClientMetadataError(`redirect_uri must be https (or http on localhost): ${uri}`);
        }
      }
      const am = client.token_endpoint_auth_method || 'client_secret_post';
      const clientId = signer.sign({
        typ: 'client',
        ru: client.redirect_uris,
        name: (client.client_name || 'MCP client').slice(0, 100),
        am,
        iat: now()
      });
      const out = { ...client, client_id: clientId, client_id_issued_at: now(), token_endpoint_auth_method: am };
      if (am === 'none') {
        delete out.client_secret;
        delete out.client_secret_expires_at;
      } else {
        out.client_secret = clientSecretFor(clientId);
        out.client_secret_expires_at = 0;
      }
      return out;
    }
  };

  const provider = {
    clientsStore,

    async authorize(client, params, res) {
      checkResource(params.resource);
      const request = signer.sign({
        typ: 'consent',
        cid: client.client_id,
        ru: params.redirectUri,
        cc: params.codeChallenge,
        st: params.state,
        exp: now() + CONSENT_TTL
      });
      sendConsent(res, 200, {
        clientName: client.client_name || 'An MCP client',
        redirectHost: new URL(params.redirectUri).host,
        request
      });
    },

    async challengeForAuthorizationCode(client, code) {
      const c = signer.verify(code, 'code');
      if (!c || c.cid !== client.client_id) throw new InvalidGrantError('Invalid or expired authorization code');
      return c.cc;
    },

    async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
      const c = signer.verify(code, 'code');
      if (!c || c.cid !== client.client_id) throw new InvalidGrantError('Invalid or expired authorization code');
      if (redirectUri && redirectUri !== c.ru) throw new InvalidGrantError('redirect_uri does not match');
      checkResource(resource);
      if (usedCodes.has(c.jti)) throw new InvalidGrantError('Authorization code already used');
      usedCodes.set(c.jti, c.exp);
      for (const [k, exp] of usedCodes) if (exp < now()) usedCodes.delete(k);
      if (!keyByFingerprint(c.kf)) throw new InvalidGrantError('The API key that approved this access no longer exists');
      return issueTokens(client.client_id, c.kf);
    },

    async exchangeRefreshToken(client, refreshToken, _scopes, resource) {
      const r = refreshToken.startsWith(TOKEN_PREFIX) ? signer.verify(refreshToken.slice(TOKEN_PREFIX.length), 'refresh') : null;
      if (!r || r.cid !== client.client_id) throw new InvalidGrantError('Invalid or expired refresh token');
      checkResource(resource);
      if (!keyByFingerprint(r.kf)) throw new InvalidGrantError('The API key that approved this access no longer exists');
      return issueTokens(client.client_id, r.kf);
    },

    async verifyAccessToken(token) {
      const a = token.startsWith(TOKEN_PREFIX) ? signer.verify(token.slice(TOKEN_PREFIX.length), 'access') : null;
      if (!a) throw new InvalidTokenError('Invalid or expired access token');
      const entry = keyByFingerprint(a.kf);
      if (!entry) throw new InvalidTokenError('Access has been revoked');
      return { token, clientId: a.cid, scopes: [], expiresAt: a.exp, extra: { allowedAccounts: entry.allowedAccounts } };
    }
  };

  const router = express.Router();

  router.use(mcpAuthRouter({
    provider,
    issuerUrl,
    resourceServerUrl: resourceUrl,
    resourceName: 'Meta Ads MCP',
    serviceDocumentationUrl: new URL('https://github.com/beingsj/Meta-Ads-MCP')
  }));

  router.post('/oauth/consent', express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
    const reqClaims = signer.verify(req.body?.request, 'consent');
    if (!reqClaims) {
      return res.status(400).type('text/plain').send('This approval request is invalid or has expired. Start connecting again from your app.');
    }
    if (req.body.decision !== 'approve') {
      return res.redirect(302, redirectWith(reqClaims.ru, { error: 'access_denied', state: reqClaims.st }));
    }
    const entry = findApiKey(config.apiKeys, req.body.api_key);
    if (!entry) {
      const client = clientsStore.getClient(reqClaims.cid);
      return sendConsent(res, 401, {
        clientName: client?.client_name || 'An MCP client',
        redirectHost: new URL(reqClaims.ru).host,
        request: req.body.request,
        error: 'That key is not valid.'
      });
    }
    const code = signer.sign({
      typ: 'code',
      cid: reqClaims.cid,
      ru: reqClaims.ru,
      cc: reqClaims.cc,
      kf: keyFingerprint(entry.key),
      jti: b64(randomBytes(12)),
      exp: now() + CODE_TTL
    });
    return res.redirect(302, redirectWith(reqClaims.ru, { code, state: reqClaims.st }));
  });

  return {
    router,
    provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resourceUrl),
    isOAuthToken: (t) => typeof t === 'string' && t.startsWith(TOKEN_PREFIX)
  };
}
