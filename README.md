# Meta Ads MCP Server

A production-ready MCP (Model Context Protocol) server that connects **ChatGPT**, **Claude**, and other AI assistants directly to your **Meta Ads Manager**.

Read campaigns, check performance, pause ads, update budgets, create campaigns — all from a chat interface.

**Live demo:** `https://meta-mcp-rho.vercel.app/mcp`

---

## What you can do

### Read
| Tool | Description |
|---|---|
| `get_ad_accounts` | List all your Meta ad accounts |
| `get_campaigns` | List campaigns for an ad account |
| `get_adsets` | List ad sets for an account or campaign |
| `get_ads` | List ads for an account, campaign, or ad set |
| `get_insights` | Get performance data (spend, clicks, CTR, ROAS, etc.) |

### Campaigns
| Tool | Description |
|---|---|
| `create_campaign` | Create a new campaign |
| `update_campaign_status` | Pause or activate a campaign |
| `update_campaign_budget` | Change daily or lifetime budget |
| `delete_campaign` | Delete a campaign permanently |

### Ad Sets
| Tool | Description |
|---|---|
| `create_adset` | Create a new ad set with geo + age targeting |
| `update_adset_status` | Pause or activate an ad set |
| `update_adset_budget` | Change ad set budget |
| `update_adset_schedule` | Update start/end dates |

### Ads
| Tool | Description |
|---|---|
| `update_ad_status` | Pause or activate a specific ad |
| `duplicate_ad` | Copy an ad to the same or different campaign |

---

## Deploy to Vercel (5 minutes)

### Step 1 — Fork or clone this repo

```bash
git clone https://github.com/beingsj/Meta-MCP.git
cd Meta-MCP
npm install
```

### Step 2 — Get your Meta Access Token

1. Go to [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create App**
2. Choose **Other** → **Business** → fill in name → **Create App**
3. Go to [developers.facebook.com/tools/explorer](https://developers.facebook.com/tools/explorer)
4. Select your app → click **Generate Access Token**
5. Add these permissions:
   - `ads_read`
   - `ads_management`
   - `business_management`
6. Click **Generate Token** and copy it

> For a non-expiring token: go to [business.facebook.com](https://business.facebook.com) → **Settings → System Users → Generate Token**

### Step 3 — Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/beingsj/Meta-MCP)

Or via CLI:

```bash
npm i -g vercel
vercel
```

### Step 4 — Set environment variables in Vercel

Go to your Vercel project → **Settings → Environment Variables** and add:

| Key | Value |
|---|---|
| `META_ACCESS_TOKEN` | Your Meta access token |
| `META_API_VERSION` | `v24.0` |

Then go to **Deployments → Redeploy**.

### Step 5 — Verify it's working

```bash
curl https://your-project.vercel.app/health
# {"ok":true,"name":"meta-ads-mcp-server","version":"2.0.0"}
```

---

## Connect to ChatGPT

1. Go to [chatgpt.com](https://chatgpt.com) → **Settings → Connectors**
2. Click **Add connector**
3. Fill in:
   - **Name:** `Meta Ads MCP`
   - **URL:** `https://your-project.vercel.app/mcp`
   - **Authentication:** None
4. Click **Save**
5. In a new chat, click the **+** icon → enable **Meta Ads MCP**

**Example prompts:**
```
List all my Meta ad accounts
Show campaign performance for the last 30 days for account 123456789
Pause campaign 987654321
Update the daily budget of campaign 123 to ₹500
Create a new awareness campaign called "Summer Sale" with a ₹200/day budget
```

## Connect to Claude

1. Go to [claude.ai](https://claude.ai) → **Settings → Integrations**
2. Click **Add Integration**
3. Enter URL: `https://your-project.vercel.app/mcp`
4. All 15 tools will be available immediately

---

## Run locally

```bash
cp .env.example .env
# Edit .env and add your META_ACCESS_TOKEN
npm run dev
```

Test locally:

```bash
# Health check
curl http://localhost:3000/health

# List tools
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

---

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `META_ACCESS_TOKEN` | Yes | — | Your Meta Graph API access token |
| `META_API_VERSION` | No | `v24.0` | Meta API version |
| `PORT` | No | `3000` | Local server port |

---

## Tech stack

- [Node.js](https://nodejs.org) 20+
- [Express](https://expressjs.com)
- [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) (`@modelcontextprotocol/sdk`)
- [Zod](https://zod.dev) for schema validation
- [Vercel](https://vercel.com) for hosting

---

## Security notes

- Your `META_ACCESS_TOKEN` is stored as a Vercel environment variable — never in code or `.env.example`
- Write tools (`create`, `update`, `delete`) require `ads_management` permission on your token
- All tools default new campaigns/ad sets to `PAUSED` status to prevent accidental spend
- Budgets are in cents — `1000` = ₹10.00 or $10.00

---

## License

MIT
