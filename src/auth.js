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

function bearer(req) {
  const m = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

const rpcError = (res, status, message) =>
  res.status(status).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message } });

/**
 * Accepts, in order:
 *   1. Authorization: Bearer <MCP API key>        (Claude Code, Cursor, scripts)
 *   2. Authorization: Bearer <OAuth access token> (claude.ai, ChatGPT connectors)
 *   3. /mcp/<MCP API key>                          (legacy, only with ALLOW_KEY_IN_URL=true)
 */
export function authMiddleware(config, oauth) {
  const challenge = oauth
    ? `Bearer resource_metadata="${oauth.resourceMetadataUrl}"`
    : 'Bearer';

  return async (req, res, next) => {
    if (config.apiKeys.length === 0) {
      if (config.allowNoAuth) {
        req.mcpAccess = { allowedAccounts: config.allowedAccounts };
        return next();
      }
      return rpcError(res, 503, 'Server has no MCP_API_KEYS configured. Refusing to run unauthenticated.');
    }

    if (req.params?.key !== undefined && !config.allowKeyInUrl) {
      return rpcError(res, 404, 'Keys in the URL are disabled. Connect to /mcp and sign in with OAuth, or send the key as "Authorization: Bearer <key>".');
    }

    const token = bearer(req) || (config.allowKeyInUrl ? req.params?.key : null);

    if (token && oauth?.isOAuthToken(token)) {
      try {
        const info = await oauth.provider.verifyAccessToken(token);
        req.auth = info;
        req.mcpAccess = { allowedAccounts: info.extra.allowedAccounts };
        return next();
      } catch (e) {
        res.set('WWW-Authenticate', `${challenge}, error="invalid_token", error_description="${e.message}"`);
        return rpcError(res, 401, e.message);
      }
    }

    const entry = findApiKey(config.apiKeys, token);
    if (!entry) {
      res.set('WWW-Authenticate', challenge);
      return rpcError(res, 401, 'Unauthorized');
    }
    req.mcpAccess = { allowedAccounts: entry.allowedAccounts };
    return next();
  };
}
