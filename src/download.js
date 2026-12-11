import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

export class DownloadError extends Error {}

// Blocks localhost, private networks and cloud metadata addresses.
export function isPrivateAddress(ip) {
  if (ip.includes(':')) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:')) return isPrivateAddress(l.slice(7));
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export async function assertPublicHttpsUrl(raw, resolve = lookup) {
  let url;
  try { url = new URL(raw); } catch { throw new DownloadError('Not a valid URL.'); }
  if (url.protocol !== 'https:') throw new DownloadError('URL must use https.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await resolve(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length) throw new DownloadError(`Could not resolve ${host}.`);
  if (addresses.some(isPrivateAddress)) throw new DownloadError('URL points to a private or local address.');
  return url;
}

/** Turns common "share" links into direct-download links. */
export function normalizeShareUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return raw; }
  const host = url.hostname.toLowerCase();

  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = url.pathname.match(/\/(?:file\/)?d\/([\w-]{10,})/)?.[1] || url.searchParams.get('id');
    if (id) return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  if (host === 'www.dropbox.com' || host === 'dropbox.com') {
    url.searchParams.delete('dl');
    url.searchParams.set('raw', '1');
    return url.href;
  }
  return raw;
}

const MAGIC = [
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
  ['image/bmp', [0x42, 0x4d]],
  ['image/tiff', [0x49, 0x49, 0x2a, 0x00]],
  ['image/tiff', [0x4d, 0x4d, 0x00, 0x2a]]
];

export function sniffImageType(buf) {
  for (const [type, sig] of MAGIC) if (sig.every((b, i) => buf[i] === b)) return type;
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Downloads a public image with a size cap, following up to 5 redirects and
 * re-checking every hop against private addresses.
 */
export async function downloadPublicImage(raw, { maxBytes, fetchImpl = fetch, resolve = lookup, timeoutMs = 30000 }) {
  let current = normalizeShareUrl(raw);
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop <= 5; hop += 1) {
    const url = await assertPublicHttpsUrl(current, resolve);
    const res = await fetchImpl(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'meta-ads-mcp image-fetch' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), url).href;
      continue;
    }
    if (!res.ok) throw new DownloadError(`Download failed: HTTP ${res.status}. Make sure the link is public.`);
    const declared = Number(res.headers.get('content-length'));
    if (declared && declared > maxBytes) throw new DownloadError(`Image is ${declared} bytes; the limit is ${maxBytes}.`);

    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > maxBytes) throw new DownloadError(`Image is larger than the ${maxBytes}-byte limit.`);
      chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    const type = sniffImageType(buf);
    if (!type) {
      const ct = res.headers.get('content-type') || 'unknown';
      throw new DownloadError(`The link did not return an image (content-type: ${ct}). For Google Drive, the file must be shared as "Anyone with the link".`);
    }
    return { buffer: buf, type, finalUrl: url.href };
  }
  throw new DownloadError('Too many redirects.');
}
