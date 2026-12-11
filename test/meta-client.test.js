import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createMetaClient, MetaApiError } from '../src/meta-client.js';

function seq(responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), init });
    const [status, body] = responses[Math.min(calls.length - 1, responses.length - 1)];
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

test('sends token in Authorization header, never in the URL, plus appsecret_proof', async () => {
  const f = seq([[200, { ok: 1 }]]);
  const c = createMetaClient({ accessToken: 'tok', appSecret: 'sec', fetchImpl: f.fetchImpl });
  await c.get('/me', { fields: 'id' });
  const { url, init } = f.calls[0];
  assert.equal(url.searchParams.get('access_token'), null);
  assert.equal(init.headers.Authorization, 'Bearer tok');
  assert.equal(url.searchParams.get('appsecret_proof'), createHmac('sha256', 'sec').update('tok').digest('hex'));
});

test('retries GET on rate limit then succeeds', async () => {
  const f = seq([[400, { error: { code: 17, message: 'User request limit reached' } }], [200, { ok: 1 }]]);
  const c = createMetaClient({ accessToken: 't', fetchImpl: f.fetchImpl, baseDelayMs: 1 });
  assert.deepEqual(await c.get('/x'), { ok: 1 });
  assert.equal(f.calls.length, 2);
});

test('does not retry a POST on a non-throttle 500 (it may already be applied)', async () => {
  const f = seq([[500, { error: { code: 100, message: 'bad' } }], [200, { ok: 1 }]]);
  const c = createMetaClient({ accessToken: 't', fetchImpl: f.fetchImpl, baseDelayMs: 1 });
  await assert.rejects(c.post('/x', {}), MetaApiError);
  assert.equal(f.calls.length, 1);
});

test('retries a POST on throttling, where Meta applied nothing', async () => {
  const f = seq([[400, { error: { code: 80004, message: 'Too many calls' } }], [200, { id: '1' }]]);
  const c = createMetaClient({ accessToken: 't', fetchImpl: f.fetchImpl, baseDelayMs: 1 });
  assert.deepEqual(await c.post('/x', {}), { id: '1' });
  assert.equal(f.calls.length, 2);
});

test('does not retry validation errors and exposes Meta details', async () => {
  const f = seq([[400, { error: { code: 100, error_subcode: 1487, message: 'Invalid parameter', error_user_msg: 'Bad budget', fbtrace_id: 'abc' } }]]);
  const c = createMetaClient({ accessToken: 't', fetchImpl: f.fetchImpl, baseDelayMs: 1 });
  const err = await c.get('/x').catch((e) => e);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(err.toJSON(), { message: 'Invalid parameter', status: 400, code: 100, subcode: 1487, user_title: null, user_message: 'Bad budget', fbtrace_id: 'abc' });
});

test('fails clearly without a token', async () => {
  const c = createMetaClient({ accessToken: '' });
  await assert.rejects(c.get('/me'), /META_ACCESS_TOKEN/);
});
