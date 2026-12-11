import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.js';

const rpc = (base, path, headers = {}) => fetch(base + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
});

test('refuses to serve when no API keys are configured', async () => {
  const s = await startServer({});
  try {
    assert.equal((await rpc(s.base, '/mcp')).status, 503);
  } finally { await s.close(); }
});

test('rejects missing and wrong keys, accepts a Bearer key', async () => {
  const s = await startServer({ MCP_API_KEYS: 'secret-key' });
  try {
    assert.equal((await rpc(s.base, '/mcp')).status, 401);
    assert.equal((await rpc(s.base, '/mcp', { authorization: 'Bearer nope' })).status, 401);
    assert.equal((await rpc(s.base, '/mcp', { authorization: 'Bearer secret-key' })).status, 200);
  } finally { await s.close(); }
});

test('keys in the URL are refused unless ALLOW_KEY_IN_URL=true', async () => {
  const off = await startServer({ MCP_API_KEYS: 'secret-key' });
  const on = await startServer({ MCP_API_KEYS: 'secret-key', ALLOW_KEY_IN_URL: 'true' });
  try {
    assert.equal((await rpc(off.base, '/mcp/secret-key')).status, 404);
    assert.equal((await rpc(on.base, '/mcp/secret-key')).status, 200);
    assert.equal((await rpc(on.base, '/mcp/wrong')).status, 401);
  } finally { await off.close(); await on.close(); }
});

test('ALLOW_NO_AUTH opens the endpoint only when no keys exist', async () => {
  const s = await startServer({ ALLOW_NO_AUTH: 'true' });
  try {
    assert.equal((await rpc(s.base, '/mcp')).status, 200);
  } finally { await s.close(); }
});

test('write tools are hidden unless ENABLE_WRITES=true', async () => {
  const ro = await startServer({ MCP_API_KEYS: 'k' });
  const rw = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' });
  try {
    const roTools = (await (await connect(ro.base, { key: 'k' })).listTools()).tools.map((t) => t.name);
    const rwTools = (await (await connect(rw.base, { key: 'k' })).listTools()).tools.map((t) => t.name);
    assert.ok(roTools.includes('get_insights'));
    assert.ok(!roTools.includes('create_campaign'));
    assert.ok(rwTools.includes('create_campaign'));
    assert.ok(rwTools.includes('create_ad'));
  } finally { await ro.close(); await rw.close(); }
});

test('CORS is closed by default', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k' });
  try {
    const res = await rpc(s.base, '/mcp', { authorization: 'Bearer k', origin: 'https://evil.example' });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  } finally { await s.close(); }
});
