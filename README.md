<div align="center">

# 🚀 Meta Ads MCP Server

### Connect your AI assistant to Meta Ads Manager

Analyze performance, manage budgets and build campaigns end to end, from a chat.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/beingsj/Meta-Ads-MCP&env=META_ACCESS_TOKEN,MCP_API_KEYS&envDescription=Meta%20token%20and%20a%20secret%20key%20that%20protects%20your%20MCP%20endpoint)
&nbsp;
[![CI](https://github.com/beingsj/Meta-Ads-MCP/actions/workflows/ci.yml/badge.svg)](https://github.com/beingsj/Meta-Ads-MCP/actions/workflows/ci.yml)
&nbsp;
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
&nbsp;
[![Node.js](https://img.shields.io/badge/Node.js-20+-green?logo=node.js)](https://nodejs.org)

**Works with Claude, ChatGPT and any MCP client that supports remote (Streamable HTTP) servers.**

</div>

---

> [!WARNING]
> This server acts on real ad accounts with real money. It **refuses to run without an API key** (`MCP_API_KEYS`), and
> **write tools are off** until you set `ENABLE_WRITES=true`. Anyone holding your key or your `/mcp/<key>` URL controls
> every ad account your Meta token can reach. Treat both like a password.

## ✨ What you can ask

> *"Show spend, CTR and ROAS by ad for last week, one row per day."*
> *"Break down campaign 1234's results by age and gender for November."*
> *"Pause every ad set with CPM above ₹250 in account 5678."*
> *"Build a paused Sales campaign: ₹1,000/day CBO, purchase-optimised ad set in Jaipur for yoga interests, using this image."*

---

## 🛠️ Tools

### 📊 Read (always available)

| Tool | What it does |
|------|-------------|
| `get_ad_accounts` | Ad accounts the token can see (filtered by your key's allowlist) |
| `get_campaigns` | Campaigns, with optional status filter |
| `get_adsets` | Ad sets in a campaign or account, including targeting and promoted object |
| `get_ads` | Ads in an ad set, campaign or account, with creative summary and review issues |
| `get_insights` | Metrics with `date_preset` **or** custom `time_range`, `time_increment` (daily/weekly/monthly), `breakdowns` (age, gender, placement, device, region…), status filter, custom fields |
| `get_ad_creatives` | Creatives in an account |
| `get_pages` | Pages the account can advertise for (needed for creatives) |
| `get_pixels` | Pixels/datasets (needed for Sales ad sets) |
| `get_custom_audiences` | Custom and lookalike audiences |
| `search_targeting` | Look up interest IDs and city/region keys |

Every list tool returns `{ data, next_cursor }`. Pass `next_cursor` back as `after` to get the next page.

### ✍️ Write (only with `ENABLE_WRITES=true`)

| Tool | What it does |
|------|-------------|
| `create_campaign` | Campaign with campaign budget (CBO) or ad-set budgets; special ad categories; PAUSED by default |
| `update_campaign_status` / `update_campaign_budget` | Pause/activate, change CBO budget |
| `delete_campaign` | Archive (default) or delete. Requires `confirm: true` |
| `create_adset` | Budget optional for CBO; bid strategy + bid cap/cost cap/min ROAS; pixel + conversion event; countries/regions/cities; age, gender, interests, custom audiences, exclusions, placements, Advantage+ audience; raw targeting override |
| `update_adset_status` / `update_adset_budget` / `update_adset_schedule` | Pause/activate, budget or bid, dates |
| `upload_ad_image` | From a public https link (Google Drive and Dropbox share links work, up to 30 MB) or small base64 → `image_hash` |
| `upload_ad_video` | From a public https link (Drive/Dropbox work); Meta downloads it, so no size limit here → `video_id` |
| `create_ad_creative` | Single image or video creative with headline, text, description and CTA |
| `create_ad` | Ad from an ad set + creative, PAUSED by default |
| `update_ad_status` / `duplicate_ad` | Pause/activate, copy an ad into an ad set |

Every write tool accepts `dry_run: true`, which validates the input and returns the exact request that *would* be sent
without changing anything. Set `DRY_RUN=true` to force this for the whole server.

**Budgets and bids are in the currency's minor unit:** `50000` = ₹500.00 or $500.00.

**Large images:** a hosting platform's request limit (about 4.5 MB on Vercel) applies to anything the AI sends *in*
the request, so `image_base64` is capped at 3 MB there. `image_url` has no such limit: the server downloads the file
itself (up to 30 MB). Share the file from Google Drive ("Anyone with the link") or Dropbox and give the AI the link.

---

## ⚡ Deploy (about 10 minutes)

### 1. Get a Meta access token

1. [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create App** → type **Business**.
2. Best option: in [Business Settings → System users](https://business.facebook.com/settings/system-users), create a
   system user, assign it **only** the ad accounts and Pages it needs, then **Generate token** for your app with:

   | Permission | Needed for |
   |---|---|
   | `ads_read` | All read tools |
   | `ads_management` | Write tools |
   | `business_management` | Accounts owned by a Business Manager |
   | `pages_show_list`, `pages_read_engagement` | May be needed for `get_pages` and creatives, depending on how the Page is assigned |

3. Copy the token, and the **App secret** (App settings → Basic). Set `META_APP_SECRET` and then turn on
   **Require App Secret** in the app's Advanced settings: a leaked token alone then can't be used outside your server.

> Give the system user the smallest set of ad accounts possible. The token, not this server, is the real limit on what can be touched.

### 2. Create an API key for the server

```bash
openssl rand -hex 32
```

### 3. Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/beingsj/Meta-Ads-MCP&env=META_ACCESS_TOKEN,MCP_API_KEYS&envDescription=Meta%20token%20and%20a%20secret%20key%20that%20protects%20your%20MCP%20endpoint)

Or with the CLI:

```bash
git clone https://github.com/beingsj/Meta-Ads-MCP.git
cd Meta-Ads-MCP
npm install
npx vercel
```

Then in **Vercel → Settings → Environment Variables** set at least `META_ACCESS_TOKEN`, `MCP_API_KEYS`,
`META_APP_SECRET` and `OAUTH_SIGNING_SECRET` (another `openssl rand -hex 32`), and `ENABLE_WRITES=true` only if you
want write tools. On a custom domain also set `PUBLIC_URL=https://your.domain`. Redeploy after changing variables.

### 4. Check it

```bash
curl https://your-project.vercel.app/health
# {"ok":true,"name":"meta-ads-mcp-server","version":"3.1.0","writes_enabled":false,"dry_run":false,"oauth":true}
```

`"oauth": false` means the server doesn't know its public URL: set `PUBLIC_URL`.

### 5. Check the write tools against your account (recommended)

Meta changes required fields between API versions. Before trusting the write tools, run the live check once on a
test or low-stakes ad account. It goes through the same tools the AI uses, creates everything **PAUSED** (no spend),
prints what Meta accepted or rejected, then deletes the test campaigns:

```bash
META_ACCESS_TOKEN=... TEST_AD_ACCOUNT_ID=act_123 TEST_PAGE_ID=456 npm run verify:live
```

It checks reads and insights; `get_pages` permissions; a campaign without a campaign budget (with
`is_adset_budget_sharing_enabled`); ad sets with Advantage+ audience off, on, and with the flag omitted; a CBO campaign
with a budget-less ad set; image upload; creative; ad; and duplicate. A `FAIL` line shows Meta's own error message,
so you know exactly which field to change.

---

## 🤖 Connect your AI

Everyone uses the same URL: `https://your-project.vercel.app/mcp`. There is no secret in it.

| Client | How it signs in |
|---|---|
| claude.ai, ChatGPT, other connector screens | **OAuth.** Add the URL as a custom connector. A sign-in page from your server opens; paste one of your `MCP_API_KEYS` once and click **Allow**. The app then gets its own tokens (1-hour access, 30-day refresh). |
| Claude Code, Claude Desktop config, Cursor, scripts | **Header** `Authorization: Bearer <key>` |

**Claude Code**

```bash
claude mcp add --transport http meta-ads https://your-project.vercel.app/mcp --header "Authorization: Bearer YOUR_KEY"
```

**claude.ai:** Settings → Connectors → Add custom connector → URL `https://your-project.vercel.app/mcp` → Connect →
paste your key on the sign-in page → Allow. Leave the OAuth client ID/secret fields empty; the server registers the
client automatically.

**ChatGPT:** Settings → Connectors (developer mode) → Create → same URL, authentication **OAuth** → paste your key on
the sign-in page.

**Revoking access:** remove the key from `MCP_API_KEYS` and redeploy. Every app approved with that key is signed out on
its next request. Changing `OAUTH_SIGNING_SECRET` signs out every OAuth app at once.

> Upgrading from 3.0? `/mcp/<key>` URLs now return 404. Switch the connector to `/mcp` + OAuth, or set
> `ALLOW_KEY_IN_URL=true` temporarily.

### Restricting accounts per key (agencies)

Give each person or client their own key, limited to specific ad accounts:

```env
MCP_API_KEYS=key_for_me:*,key_for_client_a:act_111|act_222,key_for_intern:act_333
```

A restricted key can only see those accounts and can only read or change campaigns, ad sets and ads inside them.
For a read-only intern, run a second deployment with `ENABLE_WRITES=false`.

---

## ⚙️ Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `META_ACCESS_TOKEN` | ✅ | — | Meta Marketing API token |
| `MCP_API_KEYS` | ✅ | — | Comma-separated keys, optionally `key:act_1\|act_2`. Server refuses requests without it |
| `META_APP_SECRET` | Recommended | — | Enables `appsecret_proof` |
| `ENABLE_WRITES` | | `false` | Expose write tools |
| `DRY_RUN` | | `false` | Write tools only preview requests |
| `ALLOWED_AD_ACCOUNT_IDS` | | all | Default account allowlist for keys without their own list |
| `META_API_VERSION` | | `v24.0` | Graph API version |
| `CORS_ORIGINS` | | none | Browser origins allowed to call `/mcp` |
| `META_TIMEOUT_MS` | | `30000` | Per-request timeout |
| `META_MAX_RETRIES` | | `3` | Retries on rate limits / transient errors |
| `PUBLIC_URL` | On custom domains | auto on Vercel | Public base URL; turns on OAuth |
| `OAUTH_SIGNING_SECRET` | Recommended | derived from keys | Signs OAuth tokens |
| `ALLOW_KEY_IN_URL` | | `false` | Legacy `/mcp/<key>` URLs |
| `MAX_IMAGE_BYTES` | | 8 MB (3 MB on Vercel) | Max `image_base64` upload |
| `MAX_DOWNLOAD_BYTES` | | 30 MB | Max image downloaded from `image_url` |
| `ALLOW_NO_AUTH` | | `false` | Local development only: serve `/mcp` without a key |
| `PORT` | | `3000` | Local port |

---

## 🔒 How it protects you

- **No key, no access.** `/mcp` returns 503 until `MCP_API_KEYS` is set and 401 for a wrong key (constant-time comparison).
- **No secrets in URLs.** Connector apps use OAuth 2.1 with PKCE; the sign-in page can't be framed, and tokens are tied to
  the key that approved them, so removing a key revokes them.
- **Read-only by default.** Write tools are not even listed unless `ENABLE_WRITES=true`.
- **Safe defaults.** New campaigns, ad sets, ads and copies start PAUSED. `delete_campaign` archives unless told to delete, and needs `confirm: true`.
- **Preview first.** `dry_run` on any write.
- **Token never in URLs.** Sent as an `Authorization` header with `appsecret_proof`, so it doesn't land in proxy or CDN logs.
- **Input validation.** IDs must be numeric; budgets, bids, dates and bid-strategy combinations are checked before calling Meta.
- **Account allowlists** per key.
- **No browser access** (CORS closed) unless you opt in.
- **Image downloads** only from public https hosts; private and cloud-metadata addresses are blocked.
- **Retries** only where safe: reads on transient errors, writes only on Meta throttling errors (where nothing was applied).
- **Errors are real errors** (`isError: true`) with Meta's code, subcode, user message and `fbtrace_id`, so the AI can't mistake a failed change for success.

What this server can't protect against: a leaked key, or a token with access to more accounts than
needed. Rotate the key (change `MCP_API_KEYS`, redeploy) and the Meta token if either may have leaked.

---

## 🖥️ Run locally

```bash
git clone https://github.com/beingsj/Meta-Ads-MCP.git
cd Meta-Ads-MCP
npm install
cp .env.example .env   # fill in META_ACCESS_TOKEN and MCP_API_KEYS
npm run dev
```

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer YOUR_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Tests (no Meta account needed; the Graph API is mocked):

```bash
npm test
```

---

## 🗂️ Project structure

```
src/
├── server.js        # entry point (local + Vercel)
├── app.js           # Express app, /health and /mcp routes
├── auth.js          # API key / OAuth token check on /mcp
├── oauth.js         # stateless OAuth 2.1 server (sign-in page, tokens)
├── download.js      # safe image download (redirects, size cap, Drive/Dropbox links)
├── config.js        # environment variables
├── meta-client.js   # Graph API client: auth header, appsecret_proof, timeouts, retries
├── mcp.js           # builds the MCP server per request
└── tools/
    ├── common.js    # schemas, results, allowlist guard, dry-run wrapper
    ├── read.js      # read tools
    └── write.js     # write tools
scripts/
└── verify-live.js   # live check of the write tools on a real ad account
test/                # node:test suites
```

---

## 📄 License

MIT
