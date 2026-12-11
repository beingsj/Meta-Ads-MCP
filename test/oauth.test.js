import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { startServer } from './helpers.js';

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const ENV = { MCP_API_KEYS: 'good-key:act_1', PUBLIC_URL: 'http://localhost:3000', OAUTH_SIGNING_SECRET: 'test-secret' };

const listTools = (base, token) => fetch(`${base}/mcp`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
});

async function authorize(base, key) {
  const reg = await (await fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', client_name: 'Claude <test>' })
  })).json();
  assert.ok(reg.client_id, JSON.stringify(reg));
  assert.equal(reg.client_secret, undefined);

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({
    response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'st8'
  });
  const page = await fetch(`${base}/authorize?${q}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('Claude &lt;test&gt;'), 'client name is escaped');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  const request = html.match(/name="request" value="([^"]+)"/)[1];

  const consent = (body) => fetch(`${base}/oauth/consent`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body)
  });
  const bad = await consent({ request, api_key: 'wrong', decision: 'approve' });
  assert.equal(bad.status, 401);

  const ok = await consent({ request, api_key: key, decision: 'approve' });
  assert.equal(ok.status, 302);
  const loc = new URL(ok.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, REDIRECT);
  assert.equal(loc.searchParams.get('state'), 'st8');
  return { clientId: reg.client_id, code: loc.searchParams.get('code'), verifier, consent, request };
}

const token = (base, params) => fetch(`${base}/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(params)
});

test('unauthenticated /mcp points clients at OAuth metadata', async () => {
  const s = await startServer(ENV);
  try {
    const res = await listTools(s.base, 'nothing');
    assert.equal(res.status, 401);
    assert.match(res.headers.get('www-authenticate'), /resource_metadata="http:\/\/localhost:3000\/.well-known\/oauth-protected-resource\/mcp"/);
    const prm = await (await fetch(`${s.base}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(prm.resource, 'http://localhost:3000/mcp');
    const asm = await (await fetch(`${s.base}/.well-known/oauth-authorization-server`)).json();
    assert.equal(asm.token_endpoint, 'http://localhost:3000/token');
    assert.ok(asm.code_challenge_methods_supported.includes('S256'));
  } finally { await s.close(); }
});

test('full OAuth flow: register, consent with API key, PKCE token, use, refresh', async () => {
  const s = await startServer(ENV);
  try {
    const { clientId, code, verifier } = await authorize(s.base, 'good-key');

    const wrongPkce = await token(s.base, { grant_type: 'authorization_code', code, code_verifier: 'x'.repeat(43), client_id: clientId, redirect_uri: REDIRECT });
    assert.equal(wrongPkce.status, 400);

    const res = await token(s.base, { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT });
    const tokens = await res.json();
    assert.equal(res.status, 200, JSON.stringify(tokens));
    assert.ok(tokens.access_token.startsWith('mat_'));

    const reuse = await token(s.base, { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT });
    assert.equal(reuse.status, 400, 'code is single-use');

    assert.equal((await listTools(s.base, tokens.access_token)).status, 200);
    assert.equal((await listTools(s.base, tokens.refresh_token)).status, 401, 'refresh token is not an access token');

    const refreshed = await (await token(s.base, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId })).json();
    assert.ok(refreshed.access_token);
    assert.equal((await listTools(s.base, refreshed.access_token)).status, 200);
  } finally { await s.close(); }
});

test('deny redirects back with access_denied', async () => {
  const s = await startServer(ENV);
  try {
    const { consent, request } = await authorize(s.base, 'good-key');
    const res = await consent({ request, decision: 'deny' });
    assert.equal(new URL(res.headers.get('location')).searchParams.get('error'), 'access_denied');
  } finally { await s.close(); }
});

test('removing the approving key from MCP_API_KEYS revokes its tokens', async () => {
  const a = await startServer(ENV);
  let access;
  try {
    const { clientId, code, verifier } = await authorize(a.base, 'good-key');
    access = (await (await token(a.base, { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT })).json()).access_token;
  } finally { await a.close(); }
  const b = await startServer({ ...ENV, MCP_API_KEYS: 'other-key' });
  try {
    assert.equal((await listTools(b.base, access)).status, 401);
  } finally { await b.close(); }
});

test("OAuth tokens keep the approving key's account allowlist", async () => {
  const s = await startServer(ENV, [{ match: /\/me\/adaccounts$/, reply: () => [200, { data: [{ id: 'act_1' }, { id: 'act_2' }] }] }]);
  try {
    const { clientId, code, verifier } = await authorize(s.base, 'good-key');
    const { access_token } = await (await token(s.base, { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT })).json();
    const res = await fetch(`${s.base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${access_token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ad_accounts', arguments: {} } })
    });
    const text = await res.text();
    const json = JSON.parse(text.includes('data: ') ? text.split('data: ')[1] : text);
    assert.deepEqual(JSON.parse(json.result.content[0].text).data.map((x) => x.id), ['act_1']);
  } finally { await s.close(); }
});

test('rejects non-https redirect URIs and tampered client IDs', async () => {
  const s = await startServer(ENV);
  try {
    const r = await fetch(`${s.base}/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'], token_endpoint_auth_method: 'none' })
    });
    assert.equal(r.status, 400);
    const q = new URLSearchParams({ response_type: 'code', client_id: 'eyJ0eXAiOiJjbGllbnQifQ.forged', redirect_uri: REDIRECT, code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' });
    assert.equal((await fetch(`${s.base}/authorize?${q}`)).status, 400);
  } finally { await s.close(); }
});

test('OAuth is off without PUBLIC_URL', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k' });
  try {
    assert.equal((await fetch(`${s.base}/.well-known/oauth-authorization-server`)).status, 404);
  } finally { await s.close(); }
});
