import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

/** A fake Graph API: routes is [{ method, match: RegExp, reply: (url, init) => [status, body] }]. */
export function fakeMeta(routes = []) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const params = method === 'GET' ? Object.fromEntries(u.searchParams) : Object.fromEntries(new URLSearchParams(init.body || ''));
    calls.push({ method, path: u.pathname.replace(/^\/v[\d.]+/, ''), params, headers: init.headers, url: u.toString() });
    const route = routes.find((r) => (r.method || 'GET') === method && r.match.test(u.pathname));
    const [status, body] = route ? route.reply(u, init, params) : [404, { error: { message: 'no route', code: 803 } }];
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

export async function startServer(env, routes) {
  const meta = fakeMeta(routes);
  const config = loadConfig({ META_ACCESS_TOKEN: 'tok', META_MAX_RETRIES: '0', ...env });
  const app = createApp(config, { fetchImpl: meta.fetchImpl });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, meta, close: () => new Promise((r) => { srv.close(r); srv.closeAllConnections(); }) };
}

export async function connect(base, { key, path = '/mcp' } = {}) {
  const client = new Client({ name: 'test', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(base + path), {
    requestInit: key ? { headers: { Authorization: `Bearer ${key}` } } : {}
  });
  await client.connect(transport);
  return client;
}

export const parse = (result) => JSON.parse(result.content[0].text);
