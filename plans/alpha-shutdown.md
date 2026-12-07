# Shutting down the alpha origin for sandstorm.io

## Goal

Stop depending on the old origin server (the GCE VM "alpha", 107.178.223.140)
for sandstorm.io. When this is done:

- The site is served by a Worker with static assets (Workers + Assets), not
  Cloudflare Pages.
- The few files worth keeping from the old origin are in an R2 bucket, and that
  same Worker serves them.
- Nothing on sandstorm.io needs the VM any more.

This plan covers the apex `sandstorm.io` only. The other hostnames on alpha
(`www.`, `blog.`, `apps.`, `docs.` and the rest) are being handled separately.

Builds and deploys run locally (`jekyll build`, then `wrangler deploy`). There
is no CI. The site almost never changes.

The local backup at `~/backup/sandstorm-alpha/` is **read-only** for this work.
Nothing in it gets deleted or changed. We choose what to upload with a list.

## How it works today

- **Pages project `sandstorm-website`.** It is connected to this repo on GitHub,
  builds `master` with `jekyll build`, and serves `_site`. All of its settings
  live in the dashboard. The repo has no Cloudflare config.
- **Worker `sandstorm-website`** runs on sandstorm.io. It was written in the
  dashboard in 2022 and last deployed 2024-10-07. For each GET or HEAD request:
  1. `/apps/` redirects (302) to `https://apps.sandstorm.io/`.
     `/apps/index.html` is rewritten to `/apps/`.
  2. It fetches the path from `sandstorm-website.pages.dev`. If the result
     isn't a 404, it returns it. Any `Location` header that points at
     pages.dev is changed to sandstorm.io.
  3. Otherwise it passes the request to the origin, alpha. If the origin
     doesn't return 404, it returns that response, and it records the path
     and Referer in the KV namespace `oldsite` the first time the path is seen.
  4. If both return 404, it serves the Pages 404 page.

  Known bugs: the 405 branch says `new Respnose(...)` and throws. The KV log
  records every non-404 from the origin, including 500s.
- **The `oldsite` KV log.** It has 9,365 paths. Almost all are scanner noise.
  The origin's static-file Worker (`static.js`, see below) returns a 500
  "Internal Server Error" whenever its disk service fails with anything other
  than a 404. That happens every time for paths containing `%2F` and paths
  under `.git/`. Other paths were probably logged during origin errors. The
  only real content the origin still serves is the old `.spk` packages, some
  images from the 2014 Indiegogo campaign, the CLA, and a few redirects from
  its `alpha.js`.

## What to keep from the origin

The backup at `~/backup/sandstorm-alpha/www/sandstorm.io` is a checkout of
the `published` branch from June 2021, plus files that were copied in by hand
and never committed. It has 954 files, not counting `.git`.

**Upload these to R2.** The full list is
[alpha-r2-manifest.txt](alpha-r2-manifest.txt): 151 files, 3.67 GB. The R2
key for each file is its path relative to the backup directory.

- **All 137 `.spk` packages under `apps/`.** We keep them as a historical
  archive. Two groups matter more than the rest:
  - The old app list at https://sandstorm.io/apps/index.html (which is in
    this repo) links to 25 of them.
  - The Sandstorm test suite downloads 11 of them, in `tests/` of
    sandstorm-io/sandstorm:
    - `ssjekyll5`, `ssjekyll6`, `ssjekyll7`, `ssjekyll8`
    - `david/collections3`, `david/gitweb5`,
      `david/sandstorm-powerbox-test-app4`, `david/sandstorm-test-python7`
    - `jparyani/background-test-0`,
      `jparyani/background-test-drop-wakelock-1`, `jparyani/roundcube-6`
- **The two pre-release bundles:** `sandstorm-bundle-0.1-rc1.tar.xz` and
  `sandstorm-bundle-0.1-rc2.tar.xz`.
- **The 12 Indiegogo campaign images,** which the campaign page still embeds:
  `kenton.jpg`, `jade.jpg`, `jparyani.jpg`, `luto.jpg`, `markm.jpg`,
  `drenshaw.jpg`, `swetland.jpg`, `capnp-red-sm.png`, `trythedemo.png`, and
  `fake-{facebook,g+,twitter}-follow.png`.

**Don't upload anything else.** It stays only in the local backup. That
includes:

- The 526 files that are older copies of paths the current Jekyll build also
  produces. The fallback never serves them.
- `redesign/`, an abandoned redesign. It includes its own `_site/`,
  `site.tar.xz` and Qt Creator project files.
- `.git/`, `.gitignore` and `.well-known/keybase.txt`.
- `cla/`. The CLA no longer applies.
- The "next" homepage experiment: `index-next.html`, `style-next.css`,
  `garply.jpg`, `jasvir.jpg` and `smiley.png`.
- `ga-helper.js`.
- Unused or bot-only images: `95p.png`, `draw-io-logo.svg`, `fakeembed.jpg`,
  `meteor-spk-video-preview.png`, `sandcat-oauth-logo{,2}.png`,
  `images/twitter{,-lbg}.svg`, `example-tweet.png`, `github-ribbon.png`,
  `gitlab-diaspora.png`, `gitlab.png`, `gitlab-small.png`, `gitweb.png`,
  `gitweb-small.png`, `mobile{1,2}.png`, `audreyt.jpg`, `wagner.jpg`,
  `sandcat{1,2,3}.png` and `sandcat-story-part1.{png,svg}`.
- `apps/{groovebasin,wordpress1,wordpress2}-big.png`. The apps page uses the
  copies in this repo instead.
- `apps/ethercalc-201412050.spk.asc` and
  `apps/jparyani/test_inline_powerbox.html`.

## What alpha's web server does for sandstorm.io

Since July 2022, alpha (host `alpha2`) has served HTTP with `cfwrkr`, a
pre-release build of workerd. It runs as the systemd service
`cfwrkr.service`, with `/etc/cfwrkr/config.capnp`. A copy of `/etc/cfwrkr` and
the `cfwrkr.service` and `cfwrkr.socket` units is in
`~/backup/sandstorm-alpha/cfwrkr/`, both as `alpha-cfwrkr-config.tar.gz` and
unpacked. It was fetched on 2026-12-06 and checked against the server's
checksums. The files are:

- `config.capnp`: the services. The `main` Worker gets a service binding
  for each static host. Each host is a copy of `static.js` with its own disk
  directory under `/var/www/` and its own options. sandstorm.io uses
  `hideHtmlExtension`.
- `alpha.js`: the `main` Worker. It handles:
  - HTTPS redirects
  - redirects for single URLs and whole hosts
  - headers
  - routing to the static hosts
  
  Anything else is proxied to Sandstorm on `localhost:8080`.
- `static.js`: serves files from disk.
- `sserve-conf.capnp`: the config schema.

The nginx config in `~/backup/sandstorm-alpha/nginx/`, fetched on
2026-12-05, is older and hasn't been used since cfwrkr replaced nginx. Its
sandstorm.io rules are the same as `alpha.js`, except for the small
differences noted below.

### Redirects

These are the `sandstorm.io/...` entries in `alpha.js`'s
`EXACT_URL_REDIRECTS`. They are all exact matches, and all 302s that keep the
query string.

| Path | Target | Decision |
|---|---|---|
| `/apps/` | `https://apps.sandstorm.io/?$args` | Keep, without the literal `?$args`. That string is a leftover from the nginx config: alpha would send `/apps/?q=x` to `https://apps.sandstorm.io/?$args?q=x`. Requests never reached it, because the dashboard Worker answers `/apps/` first and keeps the query string properly. The new Worker does the same. |
| `/docs` | `https://docs.sandstorm.io/` | Keep |
| `/meteor-spk` | `https://github.com/sandstorm-io/meteor-spk` | Keep |
| `/slides` | `https://docs.google.com/presentation/d/111cbbiLW0EQ5ZRW0CJkdnBcBbCgPpjiTQULNja-9FLM/edit?usp=sharing` | Keep |
| `/demo` | `https://demo.sandstorm.io/demo` | Drop. The demo is going away. In nginx this was a prefix match. |
| `/vote` | `https://alpha.sandstorm.io/grain/yjNpfjNjCHS9rqM34MGnbs` | Drop |
| `/get-feature-key` | `https://work.sandstorm.io/` | Drop |
| `/install/` | `https://sandstorm.io/install` | No rule needed. The asset layer already turns `/install/` into `/install`, as Pages does today. |

In `_redirects`, the kept ones are 302s, except `/apps/`, which the Worker
handles.

### Other behavior

- **URL handling.** `static.js` behaves the same as the asset layer's
  `auto-trailing-slash`:
  - it serves `foo.html` at `/foo` and `index.html` for directories
  - it redirects `*.html` and `*/index.html` to the shorter URL
  - it redirects a directory without its trailing slash
  
  Its redirects are 302s. The asset layer uses 307s, which are also
  temporary.
- **Content types.** `static.js` picks them by extension, using the same
  types that `tools/upload-archive.sh` stores in R2:
  - `.spk` isn't in its table, so it falls back to `application/octet-stream`
  - `.xz`: `application/x-xz`
  - `.png`: `image/png`
  - `.jpg`: `image/jpeg`
- **Non-GET requests.** `static.js` returns 501, but those requests never
  reach it: the dashboard Worker handles them first, and the `Respnose` typo
  makes it throw. The new Worker returns a proper 405.
- **Fonts CORS.** `alpha.js` adds `Access-Control-Allow-Origin: *` to
  `/fonts/`. Other sites still depend on it:
  - the CSS for `apps.sandstorm.io`
  - the Sandstorm docs theme (`docs/sandstorm_readthedocs_modified_theme/base.html`
    in sandstorm-io/sandstorm)
  
  Pages currently sends this header on every response. Workers Assets
  doesn't send it by default, so add a `_headers` rule for `/fonts/*`.
- **`.spk` over plain HTTP.** `alpha.js` serves `.spk` files over HTTP
  instead of redirecting, because Sandstorm checks package hashes after
  downloading. This no longer matters: Cloudflare already redirects
  `http://sandstorm.io/...` to HTTPS before the request reaches the origin,
  and the Sandstorm tests that use `http://` URLs follow the redirect. Don't
  recreate it.
- **Cache and HSTS headers.** `alpha.js` adds both to everything it serves:
  - `Cache-Control: public, max-age=31536000` for `.spk` and archive
    files, and `max-age=3600` for everything else
  - `Strict-Transport-Security: max-age=31536000`
  
  The pages come from Pages today, which sends neither. That stays the same.
  For the archived files, the new Worker sends one year plus `immutable`.
  Since the archive is frozen, that also fits the Indiegogo images, which
  alpha cached for only an hour.
- **Links from other hosts land here.** `alpha.js` redirects
  `blog.sandstorm.io/<path>` to `sandstorm.io/news<path>`, and blog images
  to `sandstorm.io/news/images<path>`. Whoever moves `blog.` relies on those
  paths here: `/news/...`, `/news/images/...` (98 files in the build) and
  `/feed.xml`. They're all in the Jekyll build, so this plan doesn't change
  anything for them. One of its redirects already lands on nothing:
  `payments.sandstorm.io` goes to `sandstorm.io/preorder.html`, which no
  longer exists.

## Design

Follow the capnproto.org setup (`~/src/capnproto/doc/wrangler.jsonc` and
`worker/index.ts`).

- **`wrangler.jsonc` in this repo.** It sets:
  - Worker name `sandstorm-website`. This replaces the dashboard script.
  - Assets from `_site`, with `html_handling: "auto-trailing-slash"`, the
    behavior Pages has now.
  - An R2 binding `ARCHIVE` to the new bucket `sandstorm-old-website`.
  - A custom domain on `sandstorm.io`, with `workers_dev` and preview URLs
    turned off.
- **Redirects** go in a `_redirects` file and headers in a `_headers` file.
  Jekyll skips files whose names start with `_`, so add both to an
  `include:` list in `_config.yml`, which has none today. Without that they
  won't be copied into `_site`. The one exception is `/apps/`.
- **`/apps/` and `/apps/index.html`.** If `/apps/` were a `_redirects` entry,
  `auto-trailing-slash` would redirect `/apps/index.html` to `/apps/`, and
  `/apps/` would then send it to apps.sandstorm.io. The old apps page would
  become unreachable. Instead:
  - List both paths in `run_worker_first`.
  - The Worker redirects `/apps/` to apps.sandstorm.io itself, keeping the
    query string.
  - The Worker answers `/apps/index.html` with `env.ASSETS.fetch` of `/apps/`.
  
  This matches what the old Worker does. Local testing confirmed that
  `ASSETS.fetch` of `/apps/` returns `apps/index.html`.
- **The fallback.** Requests that don't match an asset reach the Worker. It
  takes the decoded path minus the leading `/`, looks it up in R2, and
  otherwise serves `404.html` with status 404. It never forwards a request to
  an origin. It only looks up keys shaped like the manifest's entries:
  - `apps/*.spk` and `apps/<user>/*.spk`
  - `sandstorm-bundle-*.tar.xz`
  - `*.jpg` and `*.png` at the root
  
  That keeps scanner traffic from turning into R2 reads.
- **Caching.** As in capnproto, R2 reads go through a separate entrypoint with
  Cloudflare's cache turned on. It uses `cross_version_cache`, a cache key of
  `/` plus the R2 key, and `Cache-Control: public, max-age=31536000,
  immutable`. Everything in the bucket is frozen. The cache also answers
  Range requests, which matters for `.spk` files as large as 164 MB. It only
  does that for responses with `Accept-Ranges: bytes`, so `ArchiveFiles`
  sends that header.
- **Content types** are stored as R2 HTTP metadata when uploading:
  - `.spk`: `application/octet-stream`
  - `.tar.xz`: `application/x-xz`
  - images: by file extension
- **Only GET and HEAD** are allowed. Anything else gets a 405 with an `Allow`
  header.

## Steps

### Done locally (2026-12-05), not yet committed

- **Build.** Pages did the build until now. The 2020 gem lockfile wouldn't
  install on Ruby 3.3, so I made these changes:
  - `Gemfile`: Jekyll is now `~> 3.10` (resolved to 3.10.0), and I added
    `kramdown-parser-gfm`, which Jekyll 3.9+ needs.
  - `Gemfile.lock`: regenerated, and now bundled with Bundler 2.6.7.
  
  `bundle exec jekyll build` output is byte-for-byte identical to the
  January 2024 build, apart from `_redirects` and `_headers`.
  `_config.yml` now has an `include:` list for those two files, and its
  `exclude:` list now also covers the Worker project files and `plans/`.
- **Worker.** These files are written:
  - `wrangler.jsonc`, `worker/index.ts`, `_redirects` and `_headers`
  - `package.json` (`npm run build`, `test`, `typecheck`, `preview`,
    `deploy`)
  - `tools/upload-archive.sh`, which takes `--local` or `--remote`
  - tests in `test/worker.test.ts`
- **Testing.** `npm test` passes all 19 tests, and `npm run typecheck` is
  clean. I also ran `wrangler dev` against the real `_site` with six
  manifest files loaded into the local R2 simulation. Every item in the
  test list below passed except Range requests: locally there's no cache to
  answer them.
  
  One difference from before: the asset layer's `.html` and trailing-slash
  redirects are 307s. The origin used 302 and Pages uses 308.

### To do in production

1. **Bucket.** Run `npx wrangler r2 bucket create sandstorm-old-website`,
   then `tools/upload-archive.sh --remote`.
   - The script checks the whole manifest against the backup before
     uploading anything.
   - It uploads with rclone through the `r2:` remote, as
     `~/backup/sandstorm-alpha/upload-app-index.sh` does.
   - It's capped at 2 MiB/s (`BWLIMIT=...` to change), which takes about 30
     minutes for the 3.67 GB.
   - It makes one pass per file type (images, bundles, packages) and sets
     `Content-Type` explicitly.
   - Rerunning it skips files that are already uploaded.
   
   It ends with `rclone size`, which should show 151 objects totaling
   3.67 GB.

   **Done on 2026-12-06.** The bucket was created in location ENAM.
   - All 151 keys and sizes match the manifest (3,672,868,343 bytes).
   - `rclone check` found 0 MD5 differences against the backup.
   - The stored `Content-Type`s are correct.
   
   The log is in `~/backup/sandstorm-alpha/upload-old-website.log`.
2. **Test against the real bucket before the cutover.** Temporarily add
   `"remote": true` to the R2 binding in `wrangler.jsonc` and run
   `npm run preview`. That serves the local build with the production bucket,
   without deploying anything. Check:
   - a few current pages, including extensionless URLs like
     `/news/2014-08-05-ethercalc`
   - `/apps/index.html` (it should show the old apps page)
   - `/apps/` (it should redirect)
   - every package and image in the manifest
   - each kept redirect, and that `/apps/?q=x` keeps its query string
   - that `/fonts/*` sends `Access-Control-Allow-Origin: *`
   - that the dropped paths return 404
   - that a POST returns 405

   **Done on 2026-12-06. Everything passed.**
   - All 151 archived URLs returned 200 through the Worker (HEAD requests),
     with the right `Content-Type`, the `Content-Length` of the backup copy,
     and the one-year `immutable` `Cache-Control`.
   - I downloaded 16 of them in full (the 12 images, a bundle and 3
     test-suite packages), and the bytes match the backup.
   - The pages, `/apps/`, the redirects, the fonts CORS header, the 404s
     and the 405 all behaved as listed.
   - `/news/images/` (the bare directory) returns 404, the same as
     production does today.
   
   `wrangler.jsonc` is back to the committed version.
3. **Cutover.** Run `npm run deploy`. This replaces the dashboard script
   with the same name, and through the custom domain it replaces the proxied
   A record for `sandstorm.io` that points at alpha. Right afterwards, check
   a Range request on a large `.spk` and the cache headers, which can only be
   tested in production.
   **Deployed on 2026-12-06.** Two things didn't go as planned:
   - **The custom domain didn't replace the A record.** The first
     `npm run deploy` uploaded the Worker but failed to attach the custom
     domain, because the apex still had its own A record pointing at alpha.
     The new code was live through the old zone route in the meantime. I
     deleted the A record (`107.178.223.140`, proxied) and ran
     `npx wrangler triggers deploy`. The apex now has only the custom
     domain's `AAAA 100::` record, plus the mail records (MX and SPF), which
     were untouched.
   - **That broke `www.sandstorm.io` for about 20 minutes.** `www`
     (proxied) and `payments` (DNS-only) were CNAMEs to the apex, so they
     lost their origin, and `www` returned 522. I fixed it the same day:
     - `www` now redirects to the apex through a zone Redirect Rule (ruleset
       `529f2d15b4094362a133a1c950a31413`, phase
       `http_request_dynamic_redirect`). It's a 301 to
       `https://sandstorm.io` plus the path, keeping the query string, and it
       also catches plain HTTP. The proxied `www` CNAME stays as a
       placeholder, because the rule runs before any origin is contacted.
     - The `payments` record is deleted, since that host was obsolete.
       `payments.sandstorm.io` now matches the DNS-only wildcard
       `*.sandstorm.io` record, which points at alpha. That wildcard goes
       with the rest of alpha's hostnames, outside this plan.
   
   Live checks after the deploy:
   - All 151 archived files return 200 with the right type and length.
   - The cache is serving them (`cf-cache-status: HIT`).
   - **Range requests were not honored at first.** A range request returned
     200 with the whole file, on a miss and on a hit. A cached default
     entrypoint on a throwaway workers.dev Worker did the same. Temporary
     logging showed that the client's `Range` reaches the default entrypoint,
     and that on a miss the cache strips it before invoking `ArchiveFiles`.

     **Fixed on 2026-12-07.** The cache only slices responses that advertise
     `Accept-Ranges: bytes`, and `ArchiveFiles` didn't send it. It does now.
     The cache still answers the ranges itself. Entries cached before the fix
     lacked the header, so I purged the `ArchiveFiles` cache once. Zone purges
     don't reach Workers Caching, so this used a temporary deploy that called
     `ctx.cache.purge({ purgeEverything: true })` from that entrypoint, then
     redeployed without it. Checked in production afterwards:
     - A range is a `206` with the right `Content-Range`, on a `MISS` and on
       a `HIT`.
     - The bytes match the backup for leading, middle, suffix (`-50`) and
       open-ended ranges.
     - An unsatisfiable range is a `416`.
     - A full GET is still a 200 and matches the backup.

     capnproto.org's `ArchiveFiles` probably needs the same header.
4. **Clean up.** After a quiet period:
   - Remove the old zone route for the Worker, if `wrangler deploy` leaves
     it in place. **Still to check, in the dashboard.** Wrangler's logs show
     that today's deploys only touched custom domains. Neither `cf` nor
     wrangler can list zone Worker routes. The old dashboard Worker
     received traffic through one, probably `sandstorm.io/*`. A leftover
     route is harmless while it points at this same Worker, but it should
     be removed. You'll find it under Workers & Pages → sandstorm-website →
     Settings → Domains & Routes, or the sandstorm.io zone's Workers Routes.
   - ~~Turn off the Pages project's GitHub integration, then delete the
     Pages project.~~ **Done on 2026-12-06.** The project
     `sandstorm-website` is deleted, along with its GitHub integration, and
     `sandstorm-website.pages.dev` no longer resolves. Its last build, from
     the push of `44a920b`, had failed, so nothing new was ever served from
     it.
   - ~~Delete the `oldsite` KV namespace.~~ **Done on 2026-12-06.** It
     held 9,427 entries by then, because the old Worker kept logging until
     the cutover. They were exported first to
     `~/backup/sandstorm-alpha/oldsite-kv.json`, as path → Referer. The old
     dashboard Worker's source is saved next to it as
     `dashboard-worker-v2.js`.
   - ~~Remove `regenerate-site.sh`, which pushes to alpha.~~ **Done on
     2026-12-06.** Its `_pushsite`/`_published` entries in `.gitignore` and
     the `Guardfile` are gone too.
