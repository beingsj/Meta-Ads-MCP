import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s) => createHash('sha256').update(String(s)).digest();

/** Returns the matching key entry, comparing every key in constant time. */
export function findApiKey(apiKeys, presented) {
  if (!presented) return null;
  const p = digest(presented);
  let match = null;
  for (const entry of apiKeys) {
    if (timingSafeEqual(p, digest(entry.key)) && !match) match = entry;
  }
  return match;
}

export function extractKey(req) {
  const header = req.get('authorization') || '';
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  // For MCP clients that cannot send headers (e.g. some connector UIs): /mcp/<key>
  return req.params?.key || null;
}

export function authMiddleware(config) {
  return (req, res, next) => {
    if (config.apiKeys.length === 0) {
      if (config.allowNoAuth) {
        req.mcpAccess = { allowedAccounts: config.allowedAccounts };
        return next();
      }
      return res.status(503).json({
        jsonrpc: '2.0', id: null,
        error: { code: -32001, message: 'Server has no MCP_API_KEYS configured. Refusing to run unauthenticated.' }
      });
    }
    const entry = findApiKey(config.apiKeys, extractKey(req));
    if (!entry) {
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } });
    }
    req.mcpAccess = { allowedAccounts: entry.allowedAccounts };
    return next();
  };
}
