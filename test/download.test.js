import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadPublicImage, normalizeShareUrl, sniffImageType, assertPublicHttpsUrl } from '../src/download.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const publicDns = async () => [{ address: '93.184.216.34' }];

function fakeFetch(routes) {
  return async (url) => {
    const r = routes[url.href];
    if (!r) return new Response('nf', { status: 404 });
    return new Response(r.body ?? null, { status: r.status ?? 200, headers: r.headers ?? {} });
  };
}

test('share links become direct downloads', () => {
  assert.equal(normalizeShareUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing'),
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMn&export=download&confirm=t');
  assert.equal(normalizeShareUrl('https://drive.google.com/open?id=1AbCdEfGhIjKlMn'),
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMn&export=download&confirm=t');
  assert.equal(normalizeShareUrl('https://www.dropbox.com/scl/fi/abc/x.png?rlkey=k&dl=0'), 'https://www.dropbox.com/scl/fi/abc/x.png?rlkey=k&raw=1');
  assert.equal(normalizeShareUrl('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png');
});

test('downloads an image through redirects and sniffs the type', async () => {
  const fetchImpl = fakeFetch({
    'https://a.example/x': { status: 302, headers: { location: 'https://b.example/y.png' } },
    'https://b.example/y.png': { body: PNG, headers: { 'content-type': 'application/octet-stream' } }
  });
  const img = await downloadPublicImage('https://a.example/x', { maxBytes: 1000, fetchImpl, resolve: publicDns });
  assert.equal(img.type, 'image/png');
  assert.equal(img.buffer.length, PNG.length);
});

test('blocks a redirect to a private address', async () => {
  const fetchImpl = fakeFetch({ 'https://a.example/x': { status: 302, headers: { location: 'https://169.254.169.254/latest' } } });
  await assert.rejects(downloadPublicImage('https://a.example/x', { maxBytes: 1000, fetchImpl, resolve: publicDns }), /private/);
});

test('enforces the size cap while streaming', async () => {
  const fetchImpl = fakeFetch({ 'https://a.example/big': { body: Buffer.concat([PNG, Buffer.alloc(5000)]) } });
  await assert.rejects(downloadPublicImage('https://a.example/big', { maxBytes: 1000, fetchImpl, resolve: publicDns }), /limit/);
});

test('rejects non-images such as an HTML login page', async () => {
  const fetchImpl = fakeFetch({ 'https://a.example/page': { body: '<html>sign in</html>', headers: { 'content-type': 'text/html' } } });
  await assert.rejects(downloadPublicImage('https://a.example/page', { maxBytes: 1000, fetchImpl, resolve: publicDns }), /did not return an image/);
});

test('sniffImageType and URL checks', async () => {
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from('hello')), null);
  await assert.rejects(assertPublicHttpsUrl('http://example.com/a.png'), /https/);
  await assert.rejects(assertPublicHttpsUrl('https://127.0.0.1/a.png'), /private/);
  await assert.rejects(assertPublicHttpsUrl('https://[::1]/a.png'), /private/);
  await assert.rejects(assertPublicHttpsUrl('https://internal.example/a', async () => [{ address: '10.0.0.5' }]), /private/);
});
