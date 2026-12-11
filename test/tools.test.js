import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, parse } from './helpers.js';

const ok = (body) => () => [200, body];

test('list tools return next_cursor and pass the after cursor', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k' }, [
    { match: /\/act_1\/campaigns$/, reply: ok({ data: [{ id: '5' }], paging: { cursors: { after: 'CUR' }, next: 'https://next' } }) }
  ]);
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = parse(await c.callTool({ name: 'get_campaigns', arguments: { ad_account_id: '1', after: 'PREV', effective_status: ['ACTIVE'] } }));
    assert.deepEqual(r, { data: [{ id: '5' }], next_cursor: 'CUR' });
    const call = s.meta.calls.at(-1);
    assert.equal(call.params.after, 'PREV');
    assert.equal(call.params.filtering, JSON.stringify([{ field: 'effective_status', operator: 'IN', value: ['ACTIVE'] }]));
  } finally { await s.close(); }
});

test('insights supports time_range, breakdowns and daily rows', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k' }, [{ match: /\/insights$/, reply: ok({ data: [] }) }]);
  try {
    const c = await connect(s.base, { key: 'k' });
    await c.callTool({ name: 'get_insights', arguments: {
      ad_account_id: 'act_1', level: 'ad', time_range: { since: '2026-11-01', until: '2026-11-30' },
      time_increment: '1', breakdowns: ['age', 'gender']
    } });
    const p = s.meta.calls.at(-1).params;
    assert.equal(s.meta.calls.at(-1).path, '/act_1/insights');
    assert.equal(p.time_range, '{"since":"2026-11-01","until":"2026-11-30"}');
    assert.equal(p.date_preset, undefined);
    assert.equal(p.breakdowns, 'age,gender');
    assert.equal(p.time_increment, '1');
    assert.equal(p.level, 'ad');
  } finally { await s.close(); }
});

test('Meta errors come back with isError=true', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k' }, [
    { match: /\/act_1\/campaigns$/, reply: () => [400, { error: { code: 100, message: 'Invalid' } }] }
  ]);
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = await c.callTool({ name: 'get_campaigns', arguments: { ad_account_id: '1' } });
    assert.equal(r.isError, true);
    assert.equal(parse(r).error.code, 100);
  } finally { await s.close(); }
});

test('non-numeric IDs are rejected before any API call', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k' });
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = await c.callTool({ name: 'get_adsets', arguments: { campaign_id: '123/../me' } });
    assert.equal(r.isError, true);
    assert.equal(s.meta.calls.length, 0);
  } finally { await s.close(); }
});

test('per-key account allowlist blocks other accounts and their objects', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k:act_1', ENABLE_WRITES: 'true' }, [
    { match: /^\/v[\d.]+\/99$/, reply: ok({ id: '99', account_id: '2' }) },
    { match: /\/me\/adaccounts$/, reply: ok({ data: [{ id: 'act_1' }, { id: 'act_2' }] }) }
  ]);
  try {
    const c = await connect(s.base, { key: 'k' });
    assert.equal((await c.callTool({ name: 'get_campaigns', arguments: { ad_account_id: '2' } })).isError, true);
    const r = await c.callTool({ name: 'update_campaign_status', arguments: { campaign_id: '99', status: 'ACTIVE' } });
    assert.equal(r.isError, true);
    assert.match(parse(r).error.message, /not belong/);
    assert.ok(!s.meta.calls.some((x) => x.method === 'POST'));
    const accounts = parse(await c.callTool({ name: 'get_ad_accounts', arguments: {} }));
    assert.deepEqual(accounts.data.map((a) => a.id), ['act_1']);
  } finally { await s.close(); }
});

test('dry_run returns the request and sends nothing', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' });
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = parse(await c.callTool({ name: 'create_campaign', arguments: {
      ad_account_id: '1', name: 'Test', objective: 'OUTCOME_SALES', dry_run: true
    } }));
    assert.equal(r.dry_run, true);
    assert.equal(r.would_send[0].path, '/act_1/campaigns');
    assert.equal(r.would_send[0].params.is_adset_budget_sharing_enabled, false);
    assert.equal(r.would_send[0].params.status, 'PAUSED');
    assert.equal(s.meta.calls.length, 0);
  } finally { await s.close(); }
});

test('create_adset builds a valid spec for a CBO sales ad set', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' }, [
    { method: 'POST', match: /\/act_1\/adsets$/, reply: ok({ id: '777' }) }
  ]);
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = parse(await c.callTool({ name: 'create_adset', arguments: {
      ad_account_id: '1', campaign_id: '5', name: 'AS', optimization_goal: 'OFFSITE_CONVERSIONS',
      pixel_id: '42', conversion_event: 'PURCHASE', countries: ['in'], interests: [{ id: '600', name: 'Yoga' }]
    } }));
    assert.equal(r.adset_id, '777');
    const p = s.meta.calls.at(-1).params;
    assert.equal(p.daily_budget, undefined);
    assert.deepEqual(JSON.parse(p.promoted_object), { pixel_id: '42', custom_event_type: 'PURCHASE' });
    const t = JSON.parse(p.targeting);
    assert.deepEqual(t.geo_locations, { countries: ['IN'] });
    assert.deepEqual(t.targeting_automation, { advantage_audience: 0 });
    assert.deepEqual(t.flexible_spec, [{ interests: [{ id: '600', name: 'Yoga' }] }]);
  } finally { await s.close(); }
});

test('create_adset rejects inconsistent bidding and missing pixel', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' });
  try {
    const c = await connect(s.base, { key: 'k' });
    const base = { ad_account_id: '1', campaign_id: '5', name: 'AS', countries: ['IN'] };
    let r = await c.callTool({ name: 'create_adset', arguments: { ...base, optimization_goal: 'LINK_CLICKS', bid_amount: 100 } });
    assert.match(parse(r).error.message, /bid_strategy/);
    r = await c.callTool({ name: 'create_adset', arguments: { ...base, optimization_goal: 'OFFSITE_CONVERSIONS' } });
    assert.match(parse(r).error.message, /pixel_id/);
    assert.equal(s.meta.calls.length, 0);
  } finally { await s.close(); }
});

test('delete_campaign requires confirm and archives by default', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' }, [
    { method: 'POST', match: /\/55$/, reply: ok({ success: true }) }
  ]);
  try {
    const c = await connect(s.base, { key: 'k' });
    const bad = await c.callTool({ name: 'delete_campaign', arguments: { campaign_id: '55' } });
    assert.equal(bad.isError, true);
    assert.equal(s.meta.calls.length, 0);
    await c.callTool({ name: 'delete_campaign', arguments: { campaign_id: '55', confirm: true } });
    assert.equal(s.meta.calls.at(-1).params.status, 'ARCHIVED');
  } finally { await s.close(); }
});

test('create_ad_creative builds an image link ad', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' }, [
    { method: 'POST', match: /\/adcreatives$/, reply: ok({ id: '888' }) }
  ]);
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = parse(await c.callTool({ name: 'create_ad_creative', arguments: {
      ad_account_id: '1', name: 'C', page_id: '10', link: 'https://example.com', message: 'Hi', headline: 'H', image_hash: 'abc', call_to_action: 'SHOP_NOW'
    } }));
    assert.equal(r.creative_id, '888');
    const spec = JSON.parse(s.meta.calls.at(-1).params.object_story_spec);
    assert.equal(spec.link_data.image_hash, 'abc');
    assert.deepEqual(spec.link_data.call_to_action, { type: 'SHOP_NOW', value: { link: 'https://example.com' } });
    assert.ok(!('description' in spec.link_data));
  } finally { await s.close(); }
});

test('base64 upload over the limit tells the AI to use image_url', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true', MAX_IMAGE_BYTES: '100' });
  try {
    const c = await connect(s.base, { key: 'k' });
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200)]).toString('base64');
    const r = await c.callTool({ name: 'upload_ad_image', arguments: { ad_account_id: '1', image_base64: big } });
    assert.equal(r.isError, true);
    assert.match(parse(r).error.message, /image_url/);
  } finally { await s.close(); }
});

test('oversized request bodies get a JSON-RPC 413 that explains the fix', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', MAX_IMAGE_BYTES: '1000' });
  try {
    const res = await fetch(`${s.base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer k' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', pad: 'x'.repeat(400 * 1024) })
    });
    assert.equal(res.status, 413);
    assert.match((await res.json()).error.message, /image_url/);
  } finally { await s.close(); }
});

test('targeting_override null removes a generated key', async () => {
  const s = await startServer({ MCP_API_KEYS: 'k', ENABLE_WRITES: 'true' });
  try {
    const c = await connect(s.base, { key: 'k' });
    const r = parse(await c.callTool({ name: 'create_adset', arguments: {
      ad_account_id: '1', campaign_id: '5', name: 'AS', optimization_goal: 'LINK_CLICKS', countries: ['IN'],
      daily_budget: 1000, targeting_override: { targeting_automation: null }, dry_run: true
    } }));
    assert.ok(!('targeting_automation' in r.would_send[0].params.targeting));
  } finally { await s.close(); }
});
