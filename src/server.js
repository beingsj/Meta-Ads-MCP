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
  if (!META_ACCESS_TOKEN) {
    throw new Error('META_ACCESS_TOKEN is missing on the server.');
  }

  const url = new URL(`${META_BASE_URL}${path}`);
  const safeParams = { ...params, access_token: META_ACCESS_TOKEN };

  Object.entries(safeParams).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Accept': 'application/json' }
  });

  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    const err = new Error(body?.error?.message || `Meta API request failed with status ${response.status}`);
    err.status = response.status;
    err.meta_error = body?.error || body;
    throw err;
  }

  return body;
}

function toolResult(data) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

function createServer() {
  const server = new McpServer({
    name: 'meta-ads-mcp-server',
    version: '1.0.0'
  });

  server.tool(
    'get_ad_accounts',
    'List Meta ad accounts available to the configured access token. Read-only.',
    {
      limit: z.number().int().min(1).max(100).default(25)
    },
    async ({ limit }) => {
      try {
        const fields = 'id,account_id,name,account_status,currency,timezone_name,business';
        const data = await metaGet('/me/adaccounts', { fields, limit });
        return toolResult(data);
      } catch (error) {
        return toolResult({ error: compactError(error) });
      }
    }
  );

  server.tool(
    'get_campaigns',
    'List campaigns for a Meta ad account. Read-only.',
    {
      ad_account_id: z.string().describe('Meta ad account ID, with or without act_ prefix.'),
      limit: z.number().int().min(1).max(100).default(50)
    },
    async ({ ad_account_id, limit }) => {
      try {
        const account = sanitizeAccountId(ad_account_id);
        const fields = 'id,name,status,effective_status,objective,created_time,updated_time,start_time,stop_time,buying_type,daily_budget,lifetime_budget';
        const data = await metaGet(`/${account}/campaigns`, { fields, limit });
        return toolResult(data);
      } catch (error) {
        return toolResult({ error: compactError(error) });
      }
    }
  );

  server.tool(
    'get_adsets',
    'List ad sets for a Meta ad account or campaign. Read-only.',
    {
      ad_account_id: z.string().describe('Meta ad account ID, with or without act_ prefix.'),
      campaign_id: z.string().optional().describe('Optional campaign ID to filter ad sets.'),
      limit: z.number().int().min(1).max(100).default(50)
    },
    async ({ ad_account_id, campaign_id, limit }) => {
      try {
        const node = campaign_id ? `/${campaign_id}/adsets` : `/${sanitizeAccountId(ad_account_id)}/adsets`;
        const fields = 'id,name,campaign_id,status,effective_status,optimization_goal,billing_event,bid_strategy,daily_budget,lifetime_budget,start_time,end_time,created_time,updated_time';
        const data = await metaGet(node, { fields, limit });
        return toolResult(data);
      } catch (error) {
        return toolResult({ error: compactError(error) });
      }
    }
  );

  server.tool(
    'get_ads',
    'List ads for a Meta ad account, campaign, or ad set. Read-only.',
    {
      ad_account_id: z.string().describe('Meta ad account ID, with or without act_ prefix.'),
      campaign_id: z.string().optional().describe('Optional campaign ID to filter ads.'),
      adset_id: z.string().optional().describe('Optional ad set ID to filter ads.'),
      limit: z.number().int().min(1).max(100).default(50)
    },
    async ({ ad_account_id, campaign_id, adset_id, limit }) => {
      try {
        const node = adset_id ? `/${adset_id}/ads` : campaign_id ? `/${campaign_id}/ads` : `/${sanitizeAccountId(ad_account_id)}/ads`;
        const fields = 'id,name,campaign_id,adset_id,status,effective_status,created_time,updated_time,creative{id,name,thumbnail_url,effective_object_story_id}';
        const data = await metaGet(node, { fields, limit });
        return toolResult(data);
      } catch (error) {
        return toolResult({ error: compactError(error) });
      }
    }
  );

  server.tool(
    'get_insights',
    'Get Meta Ads Insights for an ad account, campaign, ad set, or ad. Read-only.',
    {
      level: z.enum(['account', 'campaign', 'adset', 'ad']).default('campaign'),
      ad_account_id: z.string().describe('Required for account-level insights, with or without act_ prefix.'),
      object_id: z.string().optional().describe('Campaign ID, ad set ID, or ad ID when level is campaign, adset, or ad.'),
      date_preset: z.enum(['today', 'yesterday', 'last_7d', 'last_14d', 'last_28d', 'last_30d', 'this_month', 'last_month', 'maximum']).default('last_30d'),
      limit: z.number().int().min(1).max(500).default(100)
    },
    async ({ level, ad_account_id, object_id, date_preset, limit }) => {
      try {
        const node = level === 'account' ? sanitizeAccountId(ad_account_id) : object_id;
        if (!node) {
          return toolResult({ error: { message: 'object_id is required for campaign, adset, or ad insights.' } });
        }
        const fields = [
          'account_id', 'account_name', 'campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name',
          'spend', 'impressions', 'reach', 'frequency', 'clicks', 'inline_link_clicks', 'ctr', 'cpc', 'cpm',
          'actions', 'action_values', 'cost_per_action_type', 'purchase_roas', 'date_start', 'date_stop'
        ].join(',');
        const data = await metaGet(`/${node}/insights`, { fields, date_preset, level, limit });
        return toolResult(data);
      } catch (error) {
        return toolResult({ error: compactError(error) });
      }
    }
  );

  return server;
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, name: 'meta-ads-mcp-server', version: '1.0.0' });
});

app.all('/mcp', async (req, res) => {
  try {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    res.on('close', () => {
      transport.close();
      server.close();
    });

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
    console.log(`Meta Ads MCP server running on port ${PORT}`);
    console.log(`MCP endpoint: /mcp`);
  });
}

export default app;
