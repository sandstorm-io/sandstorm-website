This is the content of the [Sandstorm.io](https://sandstorm.io) web site.

When checking out this repository, make sure to use `--recursive` to get submodules!

    git clone --recursive git@github.com:sandstorm-io/sandstorm-website.git

If you forgot to do that, you can recover with this command.

    git submodule init
    git submodule update

To edit with live-reload:

1. Install Rubygems and bundler.
2. Install a JavaScript runtime;
   on Debian, package `nodejs` is sufficient.
3. Install gems: `bundle config set --local path vendor/bundle && bundle install`
4. Run `bundle exec guard`
5. Open [http://localhost:4000](http://localhost:4000).

## Deploying

The site is served by a Cloudflare Worker with static assets: the Jekyll
output in `_site/`, plus a frozen archive of old app packages and images in
the R2 bucket `sandstorm-old-website` (see `worker/index.ts`). Deploys are
manual, from a local build.

1. Install Ruby gems as above, and Node packages with `npm install`.
2. `npm test` runs the Worker's tests. They don't need a Jekyll build.
3. `npm run preview` builds the site and serves it locally with
   `wrangler dev`, using a local simulation of the R2 bucket.
   `tools/upload-archive.sh --local` fills that simulation from a backup of
   the old origin server.
4. `npm run deploy` builds the site and deploys it to sandstorm.io.
