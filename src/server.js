import 'dotenv/config';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { VERSION } from './mcp.js';

const config = loadConfig();

if (!config.metaAccessToken) console.warn('Warning: META_ACCESS_TOKEN is not set. Meta API tools will fail until configured.');
if (config.apiKeys.length === 0 && !config.allowNoAuth) {
  console.warn('Warning: MCP_API_KEYS is not set. /mcp will refuse every request until it is.');
}
if (config.allowNoAuth && config.apiKeys.length === 0) console.warn('Warning: ALLOW_NO_AUTH=true — /mcp is open to anyone. Local use only.');
if (!config.oauthEnabled && config.apiKeys.length) {
  console.warn('Notice: OAuth is off (set PUBLIC_URL). claude.ai / ChatGPT connectors need OAuth; Bearer-key clients still work.');
}
if (config.oauthEnabled && config.oauthSigningSecretIsDerived) {
  console.warn('Notice: OAUTH_SIGNING_SECRET not set; deriving it from MCP_API_KEYS. Changing keys will sign out all OAuth clients.');
}
if (config.allowKeyInUrl) console.warn('Warning: ALLOW_KEY_IN_URL=true — API keys in URLs end up in logs and history.');
if (!config.metaAppSecret) console.warn('Notice: META_APP_SECRET is not set; appsecret_proof will not be sent.');

const app = createApp(config);

if (process.env.VERCEL !== '1') {
  app.listen(config.port, () => {
    console.log(`Meta Ads MCP server v${VERSION} on port ${config.port} (writes ${config.enableWrites ? 'ENABLED' : 'disabled'}${config.dryRun ? ', DRY_RUN' : ''})`);
  });
}

export default app;
