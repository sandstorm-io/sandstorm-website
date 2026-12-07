// Serves the parts of sandstorm.io that are not static assets. The asset layer
// (see wrangler.jsonc) answers every request that matches a file in _site/, and
// applies _site/_redirects and _site/_headers; only the remaining requests, plus
// the paths listed in run_worker_first, reach this script.

import { WorkerEntrypoint } from 'cloudflare:workers';

// Files kept from the old origin server live in R2 under their old paths, e.g.
// apps/ssjekyll8.spk. The bucket holds only what plans/alpha-r2-manifest.txt
// lists. Only names of these shapes are looked up, so that the scanner traffic
// a public site gets does not turn into R2 reads.
const ARCHIVE_FILE = /^(?:apps\/(?:[A-Za-z0-9_.+-]+\/)?[A-Za-z0-9_.+-]+\.spk|sandstorm-bundle-[A-Za-z0-9_.-]+\.tar\.xz|[A-Za-z0-9_.+-]+\.(?:jpg|png))$/;

// Used when an object was uploaded without a content type.
const CONTENT_TYPES: Record<string, string> = {
  spk: 'application/octet-stream',
  xz: 'application/x-xz',
  jpg: 'image/jpeg',
  png: 'image/png',
};

// The R2 key of the archived file that a URL asks for, if it asks for one.
function archiveKey(url: URL): string | null {
  let key: string;
  try {
    key = decodeURIComponent(url.pathname).slice(1);
  } catch {
    return null;
  }
  return ARCHIVE_FILE.test(key) ? key : null;
}

// Reads archived files from R2. wrangler.jsonc turns on Cloudflare's cache for this entrypoint
// only, so a file is read from R2 once and then served from cache. It is a separate entrypoint
// because the cache makes every request to a cached entrypoint billable, including requests
// for static assets, which are otherwise free and gain nothing from it.
//
// Whatever this returns may be cached and served to anyone, so it must not depend on the
// request's headers: it ignores preconditions, and always returns the whole file. The cache
// answers Range requests from its copy.
export class ArchiveFiles extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const key = archiveKey(new URL(request.url));
    const bucket = this.env.ARCHIVE;
    const object = key === null ? null : await (request.method === 'HEAD' ? bucket.head(key) : bucket.get(key));
    if (!key || !object) {
      // Not cached. The archive is frozen, but a 404 kept in the cache would outlive a fix to
      // the bucket, such as a file that was missed in the upload.
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', CONTENT_TYPES[key.slice(key.lastIndexOf('.') + 1)]);
    }
    headers.set('ETag', object.httpEtag);
    headers.set('Last-Modified', object.uploaded.toUTCString());
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    headers.set('Content-Length', String(object.size));
    // The cache only answers Range requests for responses that advertise byte ranges.
    headers.set('Accept-Ranges', 'bytes');

    return new Response('body' in object ? (object as R2ObjectBody).body : null, { headers });
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    const url = new URL(request.url);

    // The app list moved to apps.sandstorm.io. The query string goes along, as it did in the
    // Worker this one replaces.
    if (url.pathname === '/apps/') {
      return Response.redirect('https://apps.sandstorm.io/' + url.search, 302);
    }

    // The old app list (apps/index.html in this repo) stays readable at this one URL. The asset
    // layer serves the file at /apps/, which the redirect above takes over for everyone else.
    if (url.pathname === '/apps/index.html') {
      return env.ASSETS.fetch(new Request(new URL('/apps/', url), request));
    }

    const key = archiveKey(url);
    if (key !== null) {
      // The call goes through the cache. The key leaves out the query string and any percent
      // encoding, so that neither gives the same file a second entry.
      const response = await ctx.exports.ArchiveFiles.fetch(request, { cf: { cacheKey: '/' + key } });
      return response.status === 404 ? notFound(request, env) : response;
    }

    return notFound(request, env);
  },
} satisfies ExportedHandler<Env>;

async function notFound(request: Request, env: Env) {
  // _site/404.html is served at /404 (a request for /404.html would redirect).
  const page = await env.ASSETS.fetch(new URL('/404', request.url));
  return new Response(request.method === 'HEAD' ? null : page.body, {
    status: 404,
    headers: { 'Content-Type': page.headers.get('Content-Type') ?? 'text/html; charset=utf-8' },
  });
}
