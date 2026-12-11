import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createGuard } from './tools/common.js';
import { registerReadTools } from './tools/read.js';
import { registerWriteTools } from './tools/write.js';

export const VERSION = '3.1.0';

export function createMcpServer({ config, meta, allowedAccounts }) {
  const server = new McpServer({ name: 'meta-ads-mcp-server', version: VERSION });
  const ctx = {
    meta,
    guard: createGuard(meta, allowedAccounts),
    dryRun: config.dryRun,
    maxImageBytes: config.maxImageBytes,
    maxDownloadBytes: config.maxDownloadBytes
  };
  registerReadTools(server, ctx);
  if (config.enableWrites) registerWriteTools(server, ctx);
  return server;
}
