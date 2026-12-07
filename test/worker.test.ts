import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';

// These tests call the Worker directly, without the asset layer in front of it.
// test/assets stands in for _site/, so that they do not need a Jekyll build.

const ORIGIN = 'https://sandstorm.io';
const SPK = 'apps/ssjekyll8.spk';
const CONTENT = '0123456789abcdefghij';

function get(path: string, init?: RequestInit) {
  return exports.default.fetch(new Request(ORIGIN + path, { redirect: 'manual', ...init }));
}

// Response.text() warns about non-text content types.
async function text(res: Response) {
  return new TextDecoder().decode(await res.arrayBuffer());
}

beforeAll(async () => {
  await env.ARCHIVE.put(SPK, CONTENT, { httpMetadata: { contentType: 'application/x-test' } });
  await env.ARCHIVE.put('apps/jparyani/roundcube-6.spk', 'roundcube');
  await env.ARCHIVE.put('sandstorm-bundle-0.1-rc1.tar.xz', 'bundle');
  await env.ARCHIVE.put('fake-g+-follow.png', 'png');
  // Objects whose names the Worker must never look up.
  await env.ARCHIVE.put('apps/a/b/deep.spk', 'secret');
  await env.ARCHIVE.put('notes.txt', 'secret');
  await env.ARCHIVE.put('images/kenton.jpg', 'secret');
});

describe('archived files', () => {
  it('serves an object with its metadata', async () => {
    const res = await get('/' + SPK);
    expect(res.status).toBe(200);
    expect(await text(res)).toBe(CONTENT);
    expect(res.headers.get('Content-Type')).toBe('application/x-test');
    expect(res.headers.get('Content-Length')).toBe(String(CONTENT.length));
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('ETag')).toMatch(/^"[0-9a-f]+"$/);
    expect(res.headers.get('Last-Modified')).toMatch(/ GMT$/);
  });

  it.each([
    ['/apps/jparyani/roundcube-6.spk', 'application/octet-stream', 'roundcube'],
    ['/sandstorm-bundle-0.1-rc1.tar.xz', 'application/x-xz', 'bundle'],
    ['/fake-g+-follow.png', 'image/png', 'png'],
  ])('serves %s with a content type by extension', async (path, type, body) => {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe(type);
    expect(await text(res)).toBe(body);
  });

  it('decodes percent-encoding', async () => {
    const res = await get('/fake-g%2B-follow.png');
    expect(res.status).toBe(200);
    expect(await text(res)).toBe('png');
  });

  it('returns the 404 page for a missing archived file', async () => {
    const res = await get('/apps/nonexistent.spk');
    expect(res.status).toBe(404);
    expect(await text(res)).toContain('Test 404 page');
  });

  it('does not look up names outside the archive patterns', async () => {
    for (const path of ['/apps/a/b/deep.spk', '/notes.txt', '/images/kenton.jpg', '/apps%2Fa%2Fb%2Fdeep.spk']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await text(res), path).toContain('Test 404 page');
    }
  });

  it('answers HEAD without a body', async () => {
    const res = await get('/' + SPK, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Length')).toBe(String(CONTENT.length));
    expect(await text(res)).toBe('');
  });

  // The cache may serve what the Worker returns to anyone, so the answer must not depend on
  // the request's headers. The cache answers Range requests itself.
  it.each([
    ['Range', 'bytes=5-9'],
    ['If-Match', '"other"'],
    ['If-None-Match', '*'],
    ['If-Modified-Since', 'Fri, 01 Jan 2100 00:00:00 GMT'],
  ])('ignores %s', async (name, value) => {
    const res = await get('/' + SPK, { headers: { [name]: value } });
    expect(res.status).toBe(200);
    expect(await text(res)).toBe(CONTENT);
  });

  it('serves the same file whatever the query string', async () => {
    const res = await get('/' + SPK + '?x=1');
    expect(res.status).toBe(200);
    expect(await text(res)).toBe(CONTENT);
  });

  // What the cached entrypoint returns decides what the cache keeps.
  it('lets the cache keep files, but not a 404', async () => {
    const found = await exports.ArchiveFiles.fetch(new Request(ORIGIN + '/' + SPK));
    expect(found.status).toBe(200);
    expect(found.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    await found.arrayBuffer();

    const missing = await exports.ArchiveFiles.fetch(new Request(ORIGIN + '/apps/nonexistent.spk'));
    expect(missing.status).toBe(404);
    expect(missing.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('/apps/', () => {
  it('redirects to apps.sandstorm.io, keeping the query string', async () => {
    for (const [path, target] of [
      ['/apps/', 'https://apps.sandstorm.io/'],
      ['/apps/?q=etherpad', 'https://apps.sandstorm.io/?q=etherpad'],
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get('Location'), path).toBe(target);
    }
  });

  it('serves the old app list at /apps/index.html', async () => {
    const res = await get('/apps/index.html');
    expect(res.status).toBe(200);
    expect(await text(res)).toContain('Test old app list');
  });
});

describe('other requests', () => {
  it('serves the 404 page for unknown paths', async () => {
    for (const path of ['/nonexistent', '/.git/config', '/%2Fid_rsa', '/%E0%A4%A']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('Content-Type'), path).toMatch(/^text\/html/);
      expect(await text(res), path).toContain('Test 404 page');
    }
  });

  it('answers HEAD for an unknown path without a body', async () => {
    const res = await get('/nonexistent', { method: 'HEAD' });
    expect(res.status).toBe(404);
    expect(await text(res)).toBe('');
  });

  it('rejects other methods', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const res = await get('/' + SPK, { method });
      expect(res.status, method).toBe(405);
      expect(res.headers.get('Allow')).toBe('GET, HEAD');
    }
  });
});
