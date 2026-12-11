import express from 'express';
import cors from 'cors';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authMiddleware } from './auth.js';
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
  // MCP clients call from servers, not browsers: no cross-origin access unless explicitly allowed.
  app.use(cors({ origin: config.corsOrigins.length ? config.corsOrigins : false }));
  app.use(express.json({ limit: '12mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, name: 'meta-ads-mcp-server', version: VERSION, writes_enabled: config.enableWrites, dry_run: config.dryRun });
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

  const auth = authMiddleware(config);
  app.all('/mcp', auth, handler);
  app.all('/mcp/:key', auth, handler);

  return app;
}
