# Meta Ads MCP Server for ChatGPT Apps

Read-only Node.js MCP server that connects ChatGPT to Meta Marketing API.

## Tools

- get_ad_accounts
- get_campaigns
- get_adsets
- get_ads
- get_insights

## Local setup

```bash
npm install
cp .env.example .env
# add META_ACCESS_TOKEN to .env
npm run dev
```

Health check:

```bash
curl http://localhost:3000/health
```

MCP endpoint:

```txt
http://localhost:3000/mcp
```

## Deploy

Deploy to Render, Railway, Replit, or any Node.js host.

Set environment variables:

```txt
META_ACCESS_TOKEN=your_token
META_API_VERSION=v24.0
PORT=3000
```

Then connect in ChatGPT:

```txt
Name: Meta Ads MCP
Description: Analyze Meta ad accounts, campaigns, ad sets, ads, and insights.
Connection: Server URL
Server URL: https://your-domain.com/mcp
Authentication: No authentication
```

## Security

This server is read-only. It does not expose write tools, budget tools, pause tools, delete tools, or token values.
