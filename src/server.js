import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const PORT = process.env.PORT || 3000;
const META_API_VERSION = process.env.META_API_VERSION || 'v24.0';
const META_ACCESS_TOKEN = process.env.META_ACCESS_TOKEN;
const META_BASE_URL = `https://graph.facebook.com/${META_API_VERSION}`;

if (!META_ACCESS_TOKEN) {
  console.warn('Warning: META_ACCESS_TOKEN is not set. Meta API tools will fail until configured.');
}

function sanitizeAccountId(adAccountId) {
  if (!adAccountId) return adAccountId;
  const clean = String(adAccountId).trim();
  return clean.startsWith('act_') ? clean : `act_${clean}`;
}

function compactError(error) {
  return {
    message: error?.message || 'Unknown error',
    status: error?.status || null,
    meta_error: error?.meta_error || null
  };
}

async function metaGet(path, params = {}) {
  if (!META_ACCESS_TOKEN) throw new Error('META_ACCESS_TOKEN is missing on the server.');

  const url = new URL(`${META_BASE_URL}${path}`);
  Object.entries({ ...params, access_token: META_ACCESS_TOKEN }).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  });

  const response = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(body?.error?.message || `Meta API error ${response.status}`);
    err.status = response.status;
    err.meta_error = body?.error || body;
    throw err;
  }
  return body;
}

async function metaPost(path, params = {}) {
  if (!META_ACCESS_TOKEN) throw new Error('META_ACCESS_TOKEN is missing on the server.');

  const url = new URL(`${META_BASE_URL}${path}`);
  url.searchParams.set('access_token', META_ACCESS_TOKEN);

  const form = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
  });

  const response = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(body?.error?.message || `Meta API error ${response.status}`);
    err.status = response.status;
    err.meta_error = body?.error || body;
    throw err;
  }
  return body;
}

async function metaDelete(path) {
  if (!META_ACCESS_TOKEN) throw new Error('META_ACCESS_TOKEN is missing on the server.');

  const url = new URL(`${META_BASE_URL}${path}`);
  url.searchParams.set('access_token', META_ACCESS_TOKEN);

  const response = await fetch(url, { method: 'DELETE', headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(body?.error?.message || `Meta API error ${response.status}`);
    err.status = response.status;
    err.meta_error = body?.error || body;
    throw err;
  }
  return body;
}

function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function createServer() {
  const server = new McpServer({ name: 'meta-ads-mcp-server', version: '2.0.0' });

  // ── READ TOOLS ────────────────────────────────────────────────────────────

  server.registerTool(
    'get_ad_accounts',
    {
      description: 'List all Meta ad accounts accessible to the configured token.',
      inputSchema: {
        limit: z.number().int().min(1).max(100).default(25)
      }
    },
    async ({ limit }) => {
      try {
        const data = await metaGet('/me/adaccounts', {
          fields: 'id,account_id,name,account_status,currency,timezone_name,business',
          limit
        });
        return toolResult(data);
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'get_campaigns',
    {
      description: 'List campaigns for a Meta ad account.',
      inputSchema: {
        ad_account_id: z.string().describe('Ad account ID, with or without act_ prefix.'),
        limit: z.number().int().min(1).max(100).default(50)
      }
    },
    async ({ ad_account_id, limit }) => {
      try {
        const data = await metaGet(`/${sanitizeAccountId(ad_account_id)}/campaigns`, {
          fields: 'id,name,status,effective_status,objective,created_time,updated_time,start_time,stop_time,buying_type,daily_budget,lifetime_budget',
          limit
        });
        return toolResult(data);
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'get_adsets',
    {
      description: 'List ad sets for a Meta ad account or campaign.',
      inputSchema: {
        ad_account_id: z.string().describe('Ad account ID, with or without act_ prefix.'),
        campaign_id: z.string().optional().describe('Optional campaign ID to filter ad sets.'),
        limit: z.number().int().min(1).max(100).default(50)
      }
    },
    async ({ ad_account_id, campaign_id, limit }) => {
      try {
        const node = campaign_id
          ? `/${campaign_id}/adsets`
          : `/${sanitizeAccountId(ad_account_id)}/adsets`;
        const data = await metaGet(node, {
          fields: 'id,name,campaign_id,status,effective_status,optimization_goal,billing_event,bid_strategy,daily_budget,lifetime_budget,start_time,end_time,created_time,updated_time',
          limit
        });
        return toolResult(data);
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'get_ads',
    {
      description: 'List ads for a Meta ad account, campaign, or ad set.',
      inputSchema: {
        ad_account_id: z.string().describe('Ad account ID, with or without act_ prefix.'),
        campaign_id: z.string().optional().describe('Optional campaign ID to filter ads.'),
        adset_id: z.string().optional().describe('Optional ad set ID to filter ads.'),
        limit: z.number().int().min(1).max(100).default(50)
      }
    },
    async ({ ad_account_id, campaign_id, adset_id, limit }) => {
      try {
        const node = adset_id
          ? `/${adset_id}/ads`
          : campaign_id
            ? `/${campaign_id}/ads`
            : `/${sanitizeAccountId(ad_account_id)}/ads`;
        const data = await metaGet(node, {
          fields: 'id,name,campaign_id,adset_id,status,effective_status,created_time,updated_time,creative{id,name,thumbnail_url,effective_object_story_id}',
          limit
        });
        return toolResult(data);
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'get_insights',
    {
      description: 'Get performance insights for an ad account, campaign, ad set, or ad.',
      inputSchema: {
        level: z.enum(['account', 'campaign', 'adset', 'ad']).default('campaign'),
        ad_account_id: z.string().describe('Ad account ID (required for account-level insights).'),
        object_id: z.string().optional().describe('Campaign, ad set, or ad ID when level is not account.'),
        date_preset: z.enum(['today', 'yesterday', 'last_7d', 'last_14d', 'last_28d', 'last_30d', 'this_month', 'last_month', 'maximum']).default('last_30d'),
        limit: z.number().int().min(1).max(500).default(100)
      }
    },
    async ({ level, ad_account_id, object_id, date_preset, limit }) => {
      try {
        const node = level === 'account' ? sanitizeAccountId(ad_account_id) : object_id;
        if (!node) return toolResult({ error: { message: 'object_id is required for campaign, adset, or ad level insights.' } });
        const fields = [
          'account_id', 'account_name', 'campaign_id', 'campaign_name',
          'adset_id', 'adset_name', 'ad_id', 'ad_name',
          'spend', 'impressions', 'reach', 'frequency',
          'clicks', 'inline_link_clicks', 'ctr', 'cpc', 'cpm',
          'actions', 'action_values', 'cost_per_action_type',
          'purchase_roas', 'date_start', 'date_stop'
        ].join(',');
        const data = await metaGet(`/${node}/insights`, { fields, date_preset, level, limit });
        return toolResult(data);
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  // ── PHASE 1: CAMPAIGN WRITE TOOLS ─────────────────────────────────────────

  server.registerTool(
    'update_campaign_status',
    {
      description: 'Pause or activate a Meta campaign.',
      inputSchema: {
        campaign_id: z.string().describe('Campaign ID to update.'),
        status: z.enum(['ACTIVE', 'PAUSED']).describe('New status.')
      }
    },
    async ({ campaign_id, status }) => {
      try {
        const data = await metaPost(`/${campaign_id}`, { status });
        return toolResult({ success: true, campaign_id, status, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'update_campaign_budget',
    {
      description: 'Update the daily or lifetime budget of a Meta campaign. Budgets are in cents (e.g. 1000 = $10.00 or ₹10.00).',
      inputSchema: {
        campaign_id: z.string().describe('Campaign ID to update.'),
        daily_budget: z.number().int().positive().optional().describe('Daily budget in cents.'),
        lifetime_budget: z.number().int().positive().optional().describe('Lifetime budget in cents.')
      }
    },
    async ({ campaign_id, daily_budget, lifetime_budget }) => {
      try {
        if (!daily_budget && !lifetime_budget) {
          return toolResult({ error: { message: 'Provide either daily_budget or lifetime_budget.' } });
        }
        const params = {};
        if (daily_budget) params.daily_budget = daily_budget;
        if (lifetime_budget) params.lifetime_budget = lifetime_budget;
        const data = await metaPost(`/${campaign_id}`, params);
        return toolResult({ success: true, campaign_id, updated: params, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'create_campaign',
    {
      description: 'Create a new Meta Ads campaign. Defaults to PAUSED status for safety.',
      inputSchema: {
        ad_account_id: z.string().describe('Ad account ID, with or without act_ prefix.'),
        name: z.string().describe('Campaign name.'),
        objective: z.enum([
          'OUTCOME_AWARENESS',
          'OUTCOME_TRAFFIC',
          'OUTCOME_ENGAGEMENT',
          'OUTCOME_LEADS',
          'OUTCOME_APP_PROMOTION',
          'OUTCOME_SALES'
        ]).describe('Campaign objective.'),
        status: z.enum(['ACTIVE', 'PAUSED']).default('PAUSED').describe('Initial status. Defaults to PAUSED.'),
        daily_budget: z.number().int().positive().optional().describe('Daily budget in cents.'),
        lifetime_budget: z.number().int().positive().optional().describe('Lifetime budget in cents.'),
        special_ad_categories: z.array(z.string()).default([]).describe('Special ad categories (CREDIT, EMPLOYMENT, HOUSING). Pass empty array if none.')
      }
    },
    async ({ ad_account_id, name, objective, status, daily_budget, lifetime_budget, special_ad_categories }) => {
      try {
        const params = {
          name,
          objective,
          status,
          special_ad_categories: JSON.stringify(special_ad_categories)
        };
        if (daily_budget) params.daily_budget = daily_budget;
        if (lifetime_budget) params.lifetime_budget = lifetime_budget;
        const data = await metaPost(`/${sanitizeAccountId(ad_account_id)}/campaigns`, params);
        return toolResult({ success: true, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'delete_campaign',
    {
      description: 'Permanently delete a Meta campaign. This cannot be undone.',
      inputSchema: {
        campaign_id: z.string().describe('Campaign ID to delete.')
      }
    },
    async ({ campaign_id }) => {
      try {
        const data = await metaDelete(`/${campaign_id}`);
        return toolResult({ success: true, campaign_id, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  // ── PHASE 2: AD SET WRITE TOOLS ───────────────────────────────────────────

  server.registerTool(
    'update_adset_status',
    {
      description: 'Pause or activate a Meta ad set.',
      inputSchema: {
        adset_id: z.string().describe('Ad set ID to update.'),
        status: z.enum(['ACTIVE', 'PAUSED']).describe('New status.')
      }
    },
    async ({ adset_id, status }) => {
      try {
        const data = await metaPost(`/${adset_id}`, { status });
        return toolResult({ success: true, adset_id, status, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'update_adset_budget',
    {
      description: 'Update the daily or lifetime budget of a Meta ad set. Budgets are in cents.',
      inputSchema: {
        adset_id: z.string().describe('Ad set ID to update.'),
        daily_budget: z.number().int().positive().optional().describe('Daily budget in cents.'),
        lifetime_budget: z.number().int().positive().optional().describe('Lifetime budget in cents.')
      }
    },
    async ({ adset_id, daily_budget, lifetime_budget }) => {
      try {
        if (!daily_budget && !lifetime_budget) {
          return toolResult({ error: { message: 'Provide either daily_budget or lifetime_budget.' } });
        }
        const params = {};
        if (daily_budget) params.daily_budget = daily_budget;
        if (lifetime_budget) params.lifetime_budget = lifetime_budget;
        const data = await metaPost(`/${adset_id}`, params);
        return toolResult({ success: true, adset_id, updated: params, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'update_adset_schedule',
    {
      description: 'Update the start and/or end date of a Meta ad set.',
      inputSchema: {
        adset_id: z.string().describe('Ad set ID to update.'),
        start_time: z.string().optional().describe('Start time in ISO 8601 format e.g. 2024-06-01T00:00:00+0530.'),
        end_time: z.string().optional().describe('End time in ISO 8601 format e.g. 2024-06-30T23:59:59+0530.')
      }
    },
    async ({ adset_id, start_time, end_time }) => {
      try {
        if (!start_time && !end_time) {
          return toolResult({ error: { message: 'Provide either start_time or end_time.' } });
        }
        const params = {};
        if (start_time) params.start_time = start_time;
        if (end_time) params.end_time = end_time;
        const data = await metaPost(`/${adset_id}`, params);
        return toolResult({ success: true, adset_id, updated: params, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'create_adset',
    {
      description: 'Create a new ad set inside an existing campaign.',
      inputSchema: {
        ad_account_id: z.string().describe('Ad account ID, with or without act_ prefix.'),
        campaign_id: z.string().describe('Campaign ID to create the ad set under.'),
        name: z.string().describe('Ad set name.'),
        optimization_goal: z.enum([
          'REACH', 'IMPRESSIONS', 'LINK_CLICKS', 'LANDING_PAGE_VIEWS',
          'LEAD_GENERATION', 'CONVERSIONS', 'APP_INSTALLS', 'VIDEO_VIEWS',
          'THRUPLAY', 'PAGE_LIKES', 'POST_ENGAGEMENT'
        ]).describe('What to optimize for.'),
        billing_event: z.enum(['IMPRESSIONS', 'LINK_CLICKS', 'THRUPLAY']).default('IMPRESSIONS').describe('What you get charged for.'),
        daily_budget: z.number().int().positive().optional().describe('Daily budget in cents.'),
        lifetime_budget: z.number().int().positive().optional().describe('Lifetime budget in cents.'),
        bid_amount: z.number().int().positive().optional().describe('Bid cap in cents. Omit to use automatic bidding.'),
        targeting_countries: z.array(z.string()).default(['IN']).describe('2-letter country codes to target e.g. ["IN","US"].'),
        age_min: z.number().int().min(18).max(65).default(18).describe('Minimum age.'),
        age_max: z.number().int().min(18).max(65).default(65).describe('Maximum age.'),
        status: z.enum(['ACTIVE', 'PAUSED']).default('PAUSED').describe('Initial status. Defaults to PAUSED.'),
        start_time: z.string().optional().describe('Start time in ISO 8601 format.'),
        end_time: z.string().optional().describe('End time in ISO 8601 format.')
      }
    },
    async ({ ad_account_id, campaign_id, name, optimization_goal, billing_event, daily_budget, lifetime_budget, bid_amount, targeting_countries, age_min, age_max, status, start_time, end_time }) => {
      try {
        if (!daily_budget && !lifetime_budget) {
          return toolResult({ error: { message: 'Provide either daily_budget or lifetime_budget.' } });
        }
        const targeting = {
          geo_locations: { countries: targeting_countries },
          age_min,
          age_max
        };
        const params = { name, campaign_id, optimization_goal, billing_event, status, targeting };
        if (daily_budget) params.daily_budget = daily_budget;
        if (lifetime_budget) params.lifetime_budget = lifetime_budget;
        if (bid_amount) params.bid_amount = bid_amount;
        if (start_time) params.start_time = start_time;
        if (end_time) params.end_time = end_time;
        const data = await metaPost(`/${sanitizeAccountId(ad_account_id)}/adsets`, params);
        return toolResult({ success: true, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  // ── PHASE 3: AD WRITE TOOLS ───────────────────────────────────────────────

  server.registerTool(
    'update_ad_status',
    {
      description: 'Pause or activate a specific Meta ad.',
      inputSchema: {
        ad_id: z.string().describe('Ad ID to update.'),
        status: z.enum(['ACTIVE', 'PAUSED']).describe('New status.')
      }
    },
    async ({ ad_id, status }) => {
      try {
        const data = await metaPost(`/${ad_id}`, { status });
        return toolResult({ success: true, ad_id, status, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  server.registerTool(
    'duplicate_ad',
    {
      description: 'Create a copy of an existing Meta ad. Optionally place it in a different campaign or ad set.',
      inputSchema: {
        ad_id: z.string().describe('Ad ID to duplicate.'),
        campaign_id: z.string().optional().describe('Target campaign ID. Omit to keep in same campaign.'),
        adset_id: z.string().optional().describe('Target ad set ID. Omit to keep in same ad set.'),
        status_option: z.enum(['ACTIVE', 'PAUSED', 'INHERITED_FROM_SOURCE']).default('PAUSED').describe('Status for the duplicated ad.')
      }
    },
    async ({ ad_id, campaign_id, adset_id, status_option }) => {
      try {
        const params = { status_option };
        if (campaign_id) params.campaign_id = campaign_id;
        if (adset_id) params.adset_id = adset_id;
        const data = await metaPost(`/${ad_id}/copies`, params);
        return toolResult({ success: true, original_ad_id: ad_id, result: data });
      } catch (e) { return toolResult({ error: compactError(e) }); }
    }
  );

  return server;
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, name: 'meta-ads-mcp-server', version: '2.0.0' });
});

app.all('/mcp', async (req, res) => {
  try {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('MCP error:', error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  }
});

if (process.env.VERCEL !== '1') {
  app.listen(PORT, () => {
    console.log(`Meta Ads MCP server v2.0.0 running on port ${PORT}`);
    console.log(`MCP endpoint: /mcp`);
  });
}

export default app;
