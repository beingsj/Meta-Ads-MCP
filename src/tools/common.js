import { z } from 'zod';
import { MetaApiError } from '../meta-client.js';
import { normalizeAccountId } from '../config.js';

// ── Schemas ────────────────────────────────────────────────────────────────

export const objectId = (what) =>
  z.string().trim().regex(/^\d{1,30}$/, `${what} must be a numeric Meta ID`).describe(`${what} (numeric ID).`);

export const accountId = z
  .string()
  .trim()
  .regex(/^(act_)?\d{1,30}$/, 'ad_account_id must look like act_123 or 123')
  .describe('Ad account ID, with or without the act_ prefix.');

export const limit = (max = 100, def = 50) => z.number().int().min(1).max(max).default(def);

export const after = z.string().optional().describe('Paging cursor: pass next_cursor from a previous call to get the next page.');

export const minorUnits = (what) =>
  z.number().int().positive().describe(`${what} in the account currency's minor unit (cents/paise). 50000 = ₹500.00 or $500.00.`);

export const statusEnum = z.enum(['ACTIVE', 'PAUSED']);

// ── Results ────────────────────────────────────────────────────────────────

export function ok(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export function fail(err) {
  const error = err instanceof MetaApiError
    ? err.toJSON()
    : { message: err?.message || String(err) };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }, null, 2) }] };
}

export class UserError extends Error {}

/** Turns a Graph API list response into { data, next_cursor }. */
export function page(body) {
  const next = body?.paging?.next ? body?.paging?.cursors?.after ?? null : null;
  const out = { data: body?.data ?? [], next_cursor: next };
  if (body?.summary) out.summary = body.summary;
  return out;
}

// ── Access control (per API key ad account allowlist) ──────────────────────

export function createGuard(meta, allowedAccounts) {
  const allowed = allowedAccounts ? new Set(allowedAccounts.map(normalizeAccountId)) : null;
  const cache = new Map();

  function isAllowed(accId) {
    return !allowed || allowed.has(normalizeAccountId(accId));
  }

  async function account(accId) {
    const id = normalizeAccountId(accId);
    if (!isAllowed(id)) throw new UserError(`Ad account ${id} is not allowed for this API key.`);
    return id;
  }

  async function object(id) {
    if (!allowed) return id;
    if (!cache.has(id)) {
      cache.set(id, meta.get(`/${id}`, { fields: 'account_id' }).then((r) => r?.account_id));
    }
    const owner = await cache.get(id);
    if (!owner || !isAllowed(owner)) throw new UserError(`Object ${id} does not belong to an ad account allowed for this API key.`);
    return id;
  }

  return { account, object, isAllowed, restricted: Boolean(allowed) };
}

// ── Registration helpers ───────────────────────────────────────────────────

export function readTool(server, name, { description, inputSchema }, handler) {
  server.registerTool(
    name,
    { description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: true } },
    async (args) => {
      try { return ok(await handler(args)); } catch (e) { return fail(e); }
    }
  );
}

/**
 * Write tools get a `dry_run` flag. The handler receives `w`, whose post() either
 * performs the request or, in dry-run mode, records it and returns a placeholder.
 */
export function writeTool(server, ctx, name, { description, inputSchema, destructive = false }, handler) {
  server.registerTool(
    name,
    {
      description: `${description}${ctx.dryRun ? ' (Server is in DRY_RUN mode: nothing is sent to Meta.)' : ''}`,
      inputSchema: {
        ...inputSchema,
        dry_run: z.boolean().default(false).describe('If true, validate and return the request that would be sent, without changing anything.')
      },
      annotations: { readOnlyHint: false, destructiveHint: destructive, openWorldHint: true }
    },
    async (args) => {
      const dryRun = ctx.dryRun || args.dry_run === true;
      const requests = [];
      const w = {
        dryRun,
        post: async (path, params) => {
          if (dryRun) {
            requests.push({ method: 'POST', path, params });
            return { id: `DRY_RUN_${requests.length}`, success: true };
          }
          return ctx.meta.post(path, params);
        }
      };
      try {
        const result = await handler(args, w);
        return ok(dryRun ? { dry_run: true, would_send: requests, ...result } : { success: true, ...result });
      } catch (e) {
        return fail(e);
      }
    }
  );
}
