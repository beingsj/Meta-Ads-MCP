import express from 'express';
import cors from 'cors';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authMiddleware } from './auth.js';
import { createOAuth } from './oauth.js';
import { createMetaClient } from './meta-client.js';
import { createMcpServer, VERSION } from './mcp.js';

export function createApp(config, { fetchImpl } = {}) {
  const meta = createMetaClient({
    accessToken: config.metaAccessToken,
    appSecret: config.metaAppSecret,
    apiVersion: config.metaApiVersion,
    timeoutMs: config.requestTimeoutMs,
    maxRetries: config.maxRetries,
    fetchImpl
  });

  const app = express();
  app.disable('x-powered-by');
  // Behind Vercel's proxy: needed for correct client IPs in the OAuth rate limiters.
  if (config.onVercel) app.set('trust proxy', 1);
  // MCP clients call from servers, not browsers: no cross-origin access unless explicitly allowed.
  app.use(cors({ origin: config.corsOrigins.length ? config.corsOrigins : false }));
  // Base64 grows a file by 4/3; leave room for the JSON-RPC envelope.
  const bodyLimit = Math.ceil(config.maxImageBytes * 4 / 3) + 256 * 1024;
  app.use('/mcp', express.json({ limit: bodyLimit }));

  const oauth = config.oauthEnabled ? createOAuth(config) : null;
  if (oauth) app.use(oauth.router);

  app.get('/health', (_req, res) => {
    res.json({ ok: true, name: 'meta-ads-mcp-server', version: VERSION, writes_enabled: config.enableWrites, dry_run: config.dryRun, oauth: Boolean(oauth) });
  });

  const handler = async (req, res) => {
    try {
      const server = createMcpServer({ config, meta, allowedAccounts: req.mcpAccess.allowedAccounts });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('MCP error:', error?.message || error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  };

  const auth = authMiddleware(config, oauth);
  app.all('/mcp', auth, handler);
  app.all('/mcp/:key', auth, handler);

  // Turn body-parser errors (mainly "too large") into JSON-RPC errors the AI can act on.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        jsonrpc: '2.0', id: null,
        error: {
          code: -32600,
          message: `Request too large (limit ${Math.round(bodyLimit / 1024 / 1024 * 10) / 10} MB). ` +
            'Upload large images with image_url (a public https link, Google Drive and Dropbox share links work) instead of image_base64.'
        }
      });
    }
    const status = err?.status || err?.statusCode || 500;
    if (status >= 500) console.error('Request error:', err?.message || err);
    return res.status(status).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: status >= 500 ? 'Internal server error' : err.message } });
  });

  return app;
}
