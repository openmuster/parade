# parade docs site

The docs as a site, in the same design as muster's (openmuster.ai): this app is muster's
`apps/docs`, with parade's pages, mark and links. It renders the markdown in `docs/` at the
repository's root, which stays the source: the pages read as files too. Nothing is copied here.

```bash
pnpm dev                # http://localhost:3000
pnpm build
pnpm test               # the markdown bridge, and every docs link
pnpm preview:cf         # the Cloudflare Worker, locally
```

`lib/markdown.ts` is the bridge from the docs' conventions to the site: numbered filenames become
clean URLs, relative `.md` links become routes, GitHub notes become callouts, a filename after a
fence's language becomes its title. Docs prose stays plain markdown, with no JSX.

`lib/tokens.ts` holds muster's colours, corners and motion, copied: `@openmuster/muster` doesn't
export them. When muster's change, change these.

It is set up, as muster's is, to deploy as a Cloudflare Worker through OpenNext (`pnpm deploy:cf`),
named `parade-docs`, never `muster-docs`, at parade.openmuster.ai (the docs under `/docs`). That
needs the `openmuster.ai` zone in the Cloudflare account it deploys from. `opennextjs-cloudflare
build` has been run here; a deploy has not. Links to a page name `https://parade.openmuster.ai`
(`SITE_URL` overrides it). `.github/workflows/deploy-docs.yml` deploys it on a push to `main`, with muster's
`CLOUDFLARE_API_TOKEN` (an `openmuster` organization secret) and `CLOUDFLARE_ACCOUNT_ID`.

`proxy.ts` here matches nothing, and is here on purpose. Turbopack's root is the repository's, so
without it the build takes parade's own `proxy.ts`, the page's guard, as the site's (and the
OpenNext build fails on it). `test/proxy.test.ts` keeps it.
