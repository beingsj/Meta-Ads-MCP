<div align="center">

# 🚀 Meta Ads MCP Server

### Connect your AI assistant directly to Meta Ads Manager

Control campaigns, analyze performance, and manage budgets — all from a chat interface.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/beingsj/Meta-Ads-MCP)
&nbsp;
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
&nbsp;
[![Node.js](https://img.shields.io/badge/Node.js-20+-green?logo=node.js)](https://nodejs.org)
&nbsp;
[![MCP](https://img.shields.io/badge/Protocol-MCP-blue)](https://modelcontextprotocol.io)

**Works with ChatGPT · Claude · Any MCP-compatible AI**

---

</div>

## ✨ What You Can Do

Ask your AI assistant things like:

> *"Pause all campaigns under ₹50 CPM"*
> *"Show me ad performance for the last 7 days"*
> *"Create a new awareness campaign with ₹500/day budget"*
> *"Which ad account had the highest ROAS this month?"*

---

## 🛠️ Available Tools (15 total)

<details open>
<summary><b>📊 Read & Analytics</b></summary>

| Tool | Description |
|------|-------------|
| `get_ad_accounts` | List all your Meta ad accounts |
| `get_campaigns` | List campaigns with status, budget, objective |
| `get_adsets` | List ad sets for an account or campaign |
| `get_ads` | List ads with creative details |
| `get_insights` | Performance data — spend, clicks, CTR, CPM, ROAS |

</details>

<details open>
<summary><b>📣 Campaign Management</b></summary>

| Tool | Description |
|------|-------------|
| `create_campaign` | Create a new campaign (defaults to PAUSED) |
| `update_campaign_status` | Pause or activate a campaign |
| `update_campaign_budget` | Change daily or lifetime budget |
| `delete_campaign` | Permanently delete a campaign |

</details>

<details open>
<summary><b>🎯 Ad Set Management</b></summary>

| Tool | Description |
|------|-------------|
| `create_adset` | Create ad set with geo + age targeting |
| `update_adset_status` | Pause or activate an ad set |
| `update_adset_budget` | Update ad set budget |
| `update_adset_schedule` | Change start/end dates |

</details>

<details open>
<summary><b>🖼️ Ad Management</b></summary>

| Tool | Description |
|------|-------------|
| `update_ad_status` | Pause or activate a specific ad |
| `duplicate_ad` | Copy an ad to any campaign or ad set |

</details>

---

## ⚡ Quick Deploy (5 minutes)

### 1️⃣ &nbsp; Get Your Meta Access Token

1. Go to [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create App**
2. Choose **Other → Business** → name your app → **Create App**
3. Open [Graph API Explorer](https://developers.facebook.com/tools/explorer)
4. Select your app → **Generate Access Token**
5. Add these permissions:

   | Permission | Purpose |
   |---|---|
   | `ads_read` | Read campaigns, ad sets, ads, insights |
   | `ads_management` | Create, update, pause, delete |
   | `business_management` | Access business ad accounts |

6. Click **Generate Token** → copy it

> 💡 **For a non-expiring token:** Go to [business.facebook.com](https://business.facebook.com) → Settings → System Users → Generate Token

---

### 2️⃣ &nbsp; Deploy to Vercel

**Option A — One click:**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/beingsj/Meta-Ads-MCP)

**Option B — CLI:**

```bash
git clone https://github.com/beingsj/Meta-Ads-MCP.git
cd Meta-MCP
npm install
npm i -g vercel
vercel
```

---

### 3️⃣ &nbsp; Add Environment Variables

In your Vercel project → **Settings → Environment Variables:**

| Variable | Value |
|---|---|
| `META_ACCESS_TOKEN` | Your Meta access token |
| `META_API_VERSION` | `v24.0` |

Then → **Deployments → Redeploy**

---

### 4️⃣ &nbsp; Verify It's Live

```bash
curl https://your-project.vercel.app/health
```

Expected response:
```json
{ "ok": true, "name": "meta-ads-mcp-server", "version": "2.0.0" }
```

---

## 🤖 Connect to Your AI

### ChatGPT

1. Go to [chatgpt.com](https://chatgpt.com) → **Settings → Connectors**
2. Click **Add connector**
3. Enter:
   ```
   Name: Meta Ads MCP
   URL:  https://your-project.vercel.app/mcp
   Auth: None
   ```
4. Open a new chat → click **+** → enable **Meta Ads MCP**

### Claude (claude.ai)

1. Go to [claude.ai](https://claude.ai) → **Settings → Integrations**
2. Click **Add Integration**
3. Paste your URL: `https://your-project.vercel.app/mcp`
4. All 15 tools activate instantly

---

## 💬 Example Prompts

```
List all my Meta ad accounts
```
```
Show performance for the last 30 days across all campaigns in account 123456789
```
```
Pause campaign 987654321
```
```
Set the daily budget of ad set 456789 to ₹1000
```
```
Create an awareness campaign called "Diwali Sale" with ₹500/day in account 123456
```
```
Duplicate ad 789123 into campaign 456789
```

---

## 🖥️ Run Locally

```bash
git clone https://github.com/beingsj/Meta-Ads-MCP.git
cd Meta-MCP
npm install
cp .env.example .env
```

Edit `.env`:
```env
META_ACCESS_TOKEN=your_token_here
META_API_VERSION=v24.0
```

Start the server:
```bash
npm run dev
```

Test it:
```bash
# Health check
curl http://localhost:3000/health

# List all available tools
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

---

## 🗂️ Project Structure

```
Meta-MCP/
├── src/
│   └── server.js        # MCP server — all tools defined here
├── .env.example         # Environment variable template
├── vercel.json          # Vercel deployment config
├── package.json
└── README.md
```

---

## ⚙️ Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `META_ACCESS_TOKEN` | ✅ Yes | — | Meta Graph API access token |
| `META_API_VERSION` | No | `v24.0` | Meta API version |
| `PORT` | No | `3000` | Port for local development |

---

## 🔒 Security

- ✅ Token stored as Vercel environment variable — never in code
- ✅ New campaigns and ad sets default to **PAUSED** — no accidental spend
- ✅ Budgets use integer cents — `50000` = ₹500.00 or $500.00
- ✅ No credentials ever returned in API responses
- ✅ CORS enabled for AI client compatibility

---

## 🧰 Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20+ |
| Server | Express.js |
| Protocol | MCP (`@modelcontextprotocol/sdk`) |
| Validation | Zod |
| Hosting | Vercel (serverless) |
| API | Meta Graph API v24.0 |

---

## 📄 License

MIT — free to use, fork, and deploy.

---

<div align="center">

Built for marketers who want to manage Meta Ads with AI.

⭐ Star this repo if it helped you!

</div>
