#!/usr/bin/env node
// Live check against the real Meta API, through the same MCP tools the AI uses.
// Creates PAUSED test objects (spends nothing), reports what Meta accepts, then deletes the campaigns.
//
//   META_ACCESS_TOKEN=... TEST_AD_ACCOUNT_ID=act_123 TEST_PAGE_ID=456 npm run verify:live
//
// Optional: TEST_COUNTRY (default IN), TEST_DAILY_BUDGET in minor units (default 50000 = 500.00),
//           TEST_LINK (default https://example.com), KEEP_TEST_OBJECTS=true to skip cleanup.

import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const ACCOUNT = process.env.TEST_AD_ACCOUNT_ID;
const PAGE = process.env.TEST_PAGE_ID;
const COUNTRY = process.env.TEST_COUNTRY || 'IN';
const BUDGET = Number(process.env.TEST_DAILY_BUDGET || 50000);
const LINK = process.env.TEST_LINK || 'https://example.com';
const KEEP = process.env.KEEP_TEST_OBJECTS === 'true';

if (!process.env.META_ACCESS_TOKEN || !ACCOUNT) {
  console.error('Set META_ACCESS_TOKEN and TEST_AD_ACCOUNT_ID (and TEST_PAGE_ID for the creative/ad steps).');
  process.exit(2);
}

// A plain 1080x1080 PNG, so the test needs no image hosting.
function makePng(size = 1080) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x += 1) { row[1 + x * 3] = 24; row[2 + x * 3] = 119; row[3 + x * 3] = 242; }
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
  ]);
}

const key = randomBytes(24).toString('hex');
const config = loadConfig({ ...process.env, MCP_API_KEYS: key, ENABLE_WRITES: 'true', DRY_RUN: 'false', PUBLIC_URL: '', ALLOW_KEY_IN_URL: 'false' });
const app = createApp(config);
const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const client = new Client({ name: 'verify-live', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/mcp`), {
  requestInit: { headers: { Authorization: `Bearer ${key}` } }
}));

const results = [];
const created = [];
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

async function step(name, tool, args, { optional = false } = {}) {
  const r = await client.callTool({ name: tool, arguments: args });
  const body = JSON.parse(r.content[0].text);
  const ok = !r.isError;
  const e = body.error || {};
  const detail = ok ? '' : [e.message, e.user_title, e.user_message, e.code && `code ${e.code}/${e.subcode ?? '-'}`].filter(Boolean).join(' | ');
  results.push({ name, ok, optional, detail });
  console.log(`${ok ? 'PASS' : optional ? 'WARN' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}`);
  return ok ? body : null;
}

console.log(`Meta API ${config.metaApiVersion}, account ${ACCOUNT}\n`);

// ── Reads ────────────────────────────────────────────────────────────────
await step('get_ad_accounts', 'get_ad_accounts', { limit: 5 });
await step('get_campaigns', 'get_campaigns', { ad_account_id: ACCOUNT, limit: 5 });
await step('get_insights (daily, age breakdown)', 'get_insights', {
  ad_account_id: ACCOUNT, level: 'account', date_preset: 'last_7d', time_increment: '1', breakdowns: ['age']
});
await step('get_pixels', 'get_pixels', { ad_account_id: ACCOUNT }, { optional: true });
await step('get_custom_audiences', 'get_custom_audiences', { ad_account_id: ACCOUNT }, { optional: true });
await step('search_targeting (interest)', 'search_targeting', { type: 'adinterest', q: 'yoga', limit: 3 });
const pages = await step('get_pages (promote_pages permission)', 'get_pages', { ad_account_id: ACCOUNT }, { optional: true });

// ── Ad-set budgets: is_adset_budget_sharing_enabled + Advantage+ audience flag ──
const c1 = await step('create_campaign (ad set budgets, sends is_adset_budget_sharing_enabled=false)', 'create_campaign', {
  ad_account_id: ACCOUNT, name: `[MCP verify] ABO ${stamp}`, objective: 'OUTCOME_TRAFFIC'
});
if (c1) created.push(c1.campaign_id);

let adsetId = null;
if (c1) {
  const as = await step('create_adset (daily budget, advantage_audience=0)', 'create_adset', {
    ad_account_id: ACCOUNT, campaign_id: c1.campaign_id, name: `[MCP verify] AS ${stamp}`,
    optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE', daily_budget: BUDGET, countries: [COUNTRY]
  });
  adsetId = as?.adset_id;
  await step('create_adset (advantage_audience=1, age 18-65)', 'create_adset', {
    ad_account_id: ACCOUNT, campaign_id: c1.campaign_id, name: `[MCP verify] AS adv+ ${stamp}`,
    optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE', daily_budget: BUDGET, countries: [COUNTRY], advantage_audience: true
  });
  await step('create_adset WITHOUT targeting_automation (is the flag required?)', 'create_adset', {
    ad_account_id: ACCOUNT, campaign_id: c1.campaign_id, name: `[MCP verify] AS no-flag ${stamp}`,
    optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE', daily_budget: BUDGET, countries: [COUNTRY],
    targeting_override: { targeting_automation: null }
  }, { optional: true });
}

// ── Campaign budget (CBO) with an ad set that has no budget ─────────────
const c2 = await step('create_campaign (campaign budget / CBO)', 'create_campaign', {
  ad_account_id: ACCOUNT, name: `[MCP verify] CBO ${stamp}`, objective: 'OUTCOME_TRAFFIC',
  daily_budget: BUDGET, bid_strategy: 'LOWEST_COST_WITHOUT_CAP'
});
if (c2) {
  created.push(c2.campaign_id);
  await step('create_adset under CBO (no budget)', 'create_adset', {
    ad_account_id: ACCOUNT, campaign_id: c2.campaign_id, name: `[MCP verify] CBO AS ${stamp}`,
    optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE', countries: [COUNTRY]
  });
}

// ── Creative + ad ────────────────────────────────────────────────────────
const pageId = PAGE || pages?.data?.[0]?.id;
const img = await step('upload_ad_image (base64 PNG 1080x1080)', 'upload_ad_image', {
  ad_account_id: ACCOUNT, image_base64: makePng().toString('base64'), name: `mcp-verify-${stamp}.png`
});
if (!pageId) {
  console.log('SKIP  create_ad_creative / create_ad: set TEST_PAGE_ID (get_pages returned nothing).');
} else if (img?.image_hash) {
  const cr = await step('create_ad_creative (image link ad)', 'create_ad_creative', {
    ad_account_id: ACCOUNT, name: `[MCP verify] creative ${stamp}`, page_id: pageId, link: LINK,
    message: 'Verification ad created by meta-ads-mcp. Paused, never delivered.', headline: 'MCP verify',
    image_hash: img.image_hash, call_to_action: 'LEARN_MORE'
  });
  if (cr && adsetId) {
    const ad = await step('create_ad (PAUSED)', 'create_ad', {
      ad_account_id: ACCOUNT, adset_id: adsetId, creative_id: cr.creative_id, name: `[MCP verify] ad ${stamp}`
    });
    if (ad?.ad_id) await step('duplicate_ad (PAUSED copy)', 'duplicate_ad', { ad_id: ad.ad_id });
  }
}

// ── Cleanup ──────────────────────────────────────────────────────────────
if (KEEP) {
  console.log(`\nKEEP_TEST_OBJECTS=true: left campaigns ${created.join(', ')} (all PAUSED).`);
} else {
  for (const id of created) {
    await step(`cleanup: delete campaign ${id}`, 'delete_campaign', { campaign_id: id, mode: 'delete', confirm: true });
  }
  if (created.length) console.log('      (Uploaded image and creative stay in the account library; they never spend.)');
}

await client.close();
server.close();
server.closeAllConnections();

const failed = results.filter((r) => !r.ok && !r.optional);
console.log(`\n${results.filter((r) => r.ok).length} passed, ${failed.length} failed, ${results.filter((r) => !r.ok && r.optional).length} warnings.`);
process.exit(failed.length ? 1 : 0);
