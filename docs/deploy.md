# Deploying inlayr on Cloudflare Workers

inlayr is a mostly-static Vite bundle. Cloudflare Workers serves the `dist/`
output through its static-assets router and runs one small Worker script
(`src/worker/index.ts`) that turns the in-app feedback form into a GitHub issue.
Deployment uses **Workers Builds**, not Pages.

> This replaces the previous Pages project. The Pages Function at
> `functions/api/feedback.ts` is now `src/worker/feedback.ts`; `functions/` is
> gone, so an old Pages project would deploy the bundle without a feedback
> endpoint until it is retargeted. Deploy one project (Workers), not both.

## Branch model: `main` is production, `staging` is integration

Workers Builds has exactly one production branch; only that branch runs the
Deploy command and serves the production custom domain. Every other branch
(including `staging`) builds a Preview instead.

- **`main`** — production. Protected in GitHub (require pull requests); the only
  thing that merges into it is a `staging` release PR. Set this in the Worker's
  Builds → Production branch setting.
- **`staging`** — the integration branch every feature PR targets. Pushing to it
  (or opening a PR against it) produces a Preview, which the custom-domain
  preview hostname serves at `staging.test.inlayr3d.com`.

Releases are fast-forward-only from `staging` to `main` (the release workflow
bumps the version on `staging` and opens a `staging -> main` PR; merging that PR
deploys to production). CI runs on both branches and on PRs targeting either.

## Releasing

Run **Actions → Release → Run workflow** on `staging`:

| Input | Default | Meaning |
|---|---|---|
| `version` | `patch` | `patch`, `minor`, `major`, or an explicit semver such as `1.2.0`. |
| `prerelease` | `false` | Mark the GitHub Release as a pre-release. |
| `auto_merge` | `false` | Enable auto-merge on the `staging -> main` PR it opens. |

The workflow commits the bump to `staging`, tags it, opens the
`staging -> main` PR, and creates the GitHub Release. With `auto_merge` set it
then runs `gh pr merge --auto --merge` on that PR, authenticated as the Release
GitHub App (see below), so the PR merges by itself once `main`'s requirements
are satisfied.

`auto_merge` is only safe while `main` actually requires the `test` and `e2e`
checks and requires branches to be up to date: auto-merge is not a review step,
so whatever `main` requires is the entire gate. Remove those requirements and a
release run with `auto_merge` merges `staging` into production unchecked.

Auto-merge uses a **merge commit, not squash**. A squash rewrite would make
`main` diverge from `staging` and every later release PR conflict; the merge
commit keeps `staging` an ancestor of `main`.

## Release GitHub App (one-time setup)

The Release workflow (`.github/workflows/release.yml`) does not use
`GITHUB_TOKEN`. It authenticates as a dedicated GitHub App, for two reasons:

- `staging` is protected by a ruleset, and the app is that ruleset's only bypass
  actor, so the version-bump commit and tag can be pushed straight to `staging`.
- A PR opened with `GITHUB_TOKEN` does not trigger workflows, so the
  `staging -> main` release PR would never get the `test` and `e2e` checks that
  `main` requires. A PR opened with the app's token does.

The commit is authored by the app's bot user (`<app-slug>[bot]`). Commit and tag
are pushed with `git push --atomic`, so if the branch push is rejected the tag
is not created either.

1. **Create the app.** GitHub → Settings → Developer settings → GitHub Apps →
   New GitHub App (create it under the account that owns `lowside/inlayr`).
   - Name: anything unique, e.g. `inlayr-release`. Homepage URL: the repo URL.
   - Webhook: untick **Active** (no webhook URL or secret).
   - Repository permissions: **Contents** read and write, **Pull requests**
     read and write. Metadata read-only is added automatically. Nothing else.
   - Where can this app be installed: **Only on this account**.
2. **Generate a private key.** On the app's page → Private keys → Generate a
   private key. A `.pem` file downloads; keep it only until step 4.
3. **Install the app on this repo only.** App page → Install App → the owner
   account → **Only select repositories** → `lowside/inlayr`.
4. **Set the variable and secret** in `lowside/inlayr` → Settings → Secrets and
   variables → Actions:
   - Variable `RELEASE_APP_CLIENT_ID`: the app's **Client ID** (on the app's
     General page; it starts with `Iv`). This is not the numeric App ID shown
     beside it: the workflow passes it to `actions/create-github-app-token`'s
     `client-id` input.
   - Secret `RELEASE_APP_PRIVATE_KEY`: the full contents of the `.pem` file,
     including the `BEGIN`/`END` lines. Then delete the local `.pem`.
5. **Add a ruleset on `staging`.** Repo → Settings → Rules → Rulesets → New
   branch ruleset:
   - Enforcement status: **Active**. Target branches: include `staging`.
   - Bypass list: add the release app, mode **Always allow**. The UI picks the
     app by name. Through the REST API the bypass actor is
     `{"actor_type": "Integration", "actor_id": <numeric App ID>}`: the
     numeric App ID, not the Client ID used in step 4.
   - Rules: **Require status checks to pass** with `test` and `e2e` (the
     `ci.yml` job names); also **Block force pushes** and **Restrict
     deletions**. Add **Require a pull request before merging** if feature work
     should only reach `staging` through PRs; the app bypasses it either way.

To check the setup, run the Release workflow and confirm that the `release:`
commit on `staging` is authored by `<app-slug>[bot]` and that the
`staging -> main` PR starts the `test` and `e2e` checks. The app also needs
**Pull requests: read and write** for the `auto_merge` input to enable
auto-merge on that PR.

## Creating the Worker

1. Dashboard -> **Workers & Pages** -> **Create application**.
2. Select **GitHub** (or **GitLab**) and authenticate if prompted.
3. Pick the repository `lowside/inlayr`.
4. Configure the build settings below and select **Save and Deploy**.
5. The Worker goes live on its `workers.dev` subdomain.

The Worker name in the dashboard must match `name` in `wrangler.jsonc`
(`inlayr`), or the build fails.

## Workers Builds settings

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` (the default) |
| Root directory | (leave blank — repo root) |
| Node.js version | **24** (set the build variable `NODE_VERSION=24`) |

Enable **Preview builds** so push-to-branch gives a Preview URL. Leave
**Protect with Cloudflare Access** off for an open beta.

> The build command runs `scripts/copy-licenses.mjs` (copies license texts into
> `public/licenses/`), then `tsc --noEmit`, then `vite build`, which writes
> `dist/`. Workers Builds caches `node_modules` between builds automatically.
> `wrangler.jsonc` points `assets.directory` at `dist`, so the deploy step uploads
> exactly what the build produced.

`WORKERS_CI_COMMIT_SHA` is injected by Workers Builds; the footer's version
string uses it for the short SHA (falling back to `git rev-parse` locally).

## Build variables and Worker secrets

Two different scopes are involved and they are not interchangeable.

**Build variables** (Settings → Build → Build variables and secrets) are
available to the build command. `VITE_*` values are inlined into the public
bundle at build time.

| Variable | Required | Scope | Description |
|---|---|---|---|
| `NODE_VERSION` | Yes | Build | `24` — selects Node 24 for the build container |
| `VITE_SITE_URL` | Optional | Build | Absolute site URL without a trailing slash. Defaults to `https://inlayr3d.com` (set in `.env`). Override for Preview builds. |
| `VITE_CF_ANALYTICS_TOKEN` | Optional | Build | Cloudflare Web Analytics token. When set, the cookieless beacon is injected into `index.html` and the beacon hosts are added to the Content-Security-Policy. Leave unset to disable analytics entirely. |
| `VITE_TURNSTILE_SITE_KEY` | Optional | Build | Turnstile **site** key. Public by design; enables the widget and adds `challenges.cloudflare.com` to the policy. |
| `VITE_SHOW_SOURCE_LINK` | Optional | Build | `true` reveals the AGPL §13 source link. Leave unset while private. |

**Worker secrets** (Settings → Variables and Secrets, or `npx wrangler secret
put NAME`) are read at request time via `env` in `src/worker/index.ts`. They are
never bundled and must never use a `VITE_` prefix. `TURNSTILE_HOSTNAMES` and
`TURNSTILE_ACTION` are configuration rather than credentials, so they can be
plain variables instead of secrets.

| Name | Required | Description |
|---|---|---|
| `GITHUB_TOKEN` | Yes | Fine-grained PAT with **Issues** read/write on `lowside/inlayr` |
| `TURNSTILE_SECRET` | Yes in production | Turnstile **secret** key |
| `TURNSTILE_HOSTNAMES` | Yes whenever `TURNSTILE_SECRET` is set | Comma-separated allowlist of hostnames a token may have been solved on. Production: `inlayr3d.com`. **Never** include `localhost`/`127.0.0.1` in production. Unset/empty while the secret is set makes every submission fail with `403`. |
| `TURNSTILE_ACTION` | Optional | Expected widget action; defaults to `feedback`. Must match the `action` passed to `window.turnstile.render` when the widget renders on the client. |

## Attaching inlayr3d.com

1. Buy the domain (e.g. via Cloudflare Registrar or any registrar).
2. In the Worker → Settings → Domains & Routes → Add custom domain → `inlayr3d.com`.
3. Follow the DNS instructions (a proxied record pointing at the Worker).
4. Set `VITE_SITE_URL=https://inlayr3d.com` in production build variables (the
   `.env` default already has this; the build variable overrides it for Preview
   branches if needed).
5. Trigger a new deploy so the OG/meta URLs are built with the production domain.

## Security headers and caching

Two mechanisms are involved, and Cloudflare documents that they do not overlap
([Headers](https://developers.cloudflare.com/workers/static-assets/headers/)):
`_headers` applies to responses served by the **static-asset router**, and it is
**not** applied to responses generated by Worker code.

| Response | Header source |
|---|---|
| `index.html`, SPA fallbacks, `/assets/*`, `public/` files | `dist/_headers`, written at build time by `cfHeadersPlugin` in `vite.config.ts` |
| `/api/feedback` | `API_SECURITY_HEADERS` in `src/worker/index.ts` |
| Asset pass-through that reaches the Worker script | `withSecurityHeaders` in `src/worker/index.ts` |

All three read `src/worker/security-headers.ts`, so the policy cannot drift
between them. `_headers` is generated from that module rather than hand-written;
never edit `dist/_headers` directly.

The policy is:

- `Cache-Control: public, max-age=31536000, immutable` on `/assets/*` (Vite
  content-hashes every asset filename, so it can never change in place).
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Content-Security-Policy` with:
  - `script-src 'self' 'wasm-unsafe-eval'` — `wasm-unsafe-eval` is required for
    manifold-3d WebAssembly execution.
  - If `VITE_CF_ANALYTICS_TOKEN` is set, `https://static.cloudflareinsights.com`
    is added to `script-src` and `https://cloudflareinsights.com` to
    `connect-src`.
  - If `VITE_TURNSTILE_SITE_KEY` is set, `https://challenges.cloudflare.com` is
    added to `script-src` and `frame-src`.
- API responses additionally send `Cache-Control: no-store` and a closed
  `default-src 'none'` policy.

## Routing

`wrangler.jsonc` sets:

- `assets.directory: "dist"` — the bundle the build command writes.
- `assets.not_found_handling: "single-page-application"` — unmatched navigation
  requests get `index.html` with a `200`.
- `assets.run_worker_first: ["/api/*"]` — only API routes invoke the Worker
  script first. Everything else is served by the asset router, which keeps asset
  requests free and unlimited
  ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)).

## Third-party license notices

License texts are served at `/licenses/` from `public/licenses/`. They are
generated by `scripts/copy-licenses.mjs` (which runs automatically via
`npm run build`). The source of truth is `licenses/*.txt`,
`THIRD_PARTY_LICENSES.md`, and `src/assets/fonts/AtkinsonHyperlegible-OFL.txt`.

When adding a dependency:
1. Add its license text to `licenses/`.
2. Add a row to `THIRD_PARTY_LICENSES.md`.
3. Update `scripts/copy-licenses.mjs` and `test/licenses.test.ts` with the new
   file name mapping.
4. Run `node scripts/copy-licenses.mjs` and commit the updated `public/licenses/`.

## Feedback form setup (optional)

The in-app feedback form posts to `/api/feedback`, handled by
`src/worker/feedback.ts`:

1. **GitHub fine-grained PAT** — go to GitHub → Settings → Developer settings →
   Personal access tokens → Fine-grained tokens. Create a token scoped to the
   `lowside/inlayr` repository with **Issues** read/write, then set the Worker
   secret `GITHUB_TOKEN` (`npx wrangler secret put GITHUB_TOKEN`).

2. **Cloudflare Turnstile** — go to Cloudflare Dashboard → Turnstile → Add site.
   Choose Invisible or Managed. Put the site key in the **build** variable
   `VITE_TURNSTILE_SITE_KEY` (public, embedded in the bundle) and the secret key
   in the **Worker secret** `TURNSTILE_SECRET`. Rebuild after changing a
   `VITE_*` value; secrets take effect on the next deploy without a rebuild.

   Then set the **Worker variable** `TURNSTILE_HOSTNAMES` to the hostname(s) the
   widget is served from — `inlayr3d.com` in production (add `www.inlayr3d.com`
   too only if that host actually serves the form). Do **not** list
   `localhost`/`127.0.0.1` in production: the allowlist is what stops a token
   minted anywhere else from being replayed here. Local development is covered
   by the separate `.dev.vars` file below, where
   `TURNSTILE_HOSTNAMES=localhost,127.0.0.1` is fine.

   `TURNSTILE_ACTION` is optional and defaults to `feedback`; it must equal the
   `action` the client passes to `window.turnstile.render` in
   `src/app/main.ts`. A token's action is baked in at render time, so changing
   one side without the other rejects every submission with `403`.

   Server-side validation is not success-only, and any failure is treated as a
   verification failure rather than a server error:

   - `success === true`,
   - `action` equals `TURNSTILE_ACTION` (default `feedback`),
   - `hostname` is in `TURNSTILE_HOSTNAMES` (fail closed when the list is empty),
   - a 10 s timeout bounds the `siteverify` call, and the client IP
     (`CF-Connecting-IP`, else the first `X-Forwarded-For` value) is sent as
     `remoteip`. Network errors, timeouts, and malformed responses all return
     `403`, never `5xx`.

3. **Rate limiting** — add a Cloudflare WAF Rate Limiting rule on
   `POST /api/feedback` capped at ~10 requests per minute per IP to prevent
   abuse before Turnstile activates.

When `GITHUB_TOKEN` is not set the endpoint returns `503` and the UI shows the
"Copy report" fallback so no feedback is lost. When `TURNSTILE_SECRET` is not
set (e.g. dev), Turnstile verification is skipped entirely — including the
hostname and action checks — so the form stays usable without a widget.

Status codes worth knowing when feedback fails:

- `503` — this Worker is misconfigured: `GITHUB_TOKEN` unset, or GitHub rejected
  the token (`401`), the token's repository permissions (`403`), or the repo
  itself (`404`). Nothing will be delivered until an operator fixes it.
- `502` — GitHub failed transiently: `5xx`, a spent rate-limit budget (`403`/`429`
  with `x-ratelimit-remaining: 0`), a validation error (`422`), or no response
  within 10 s.

The issue-creation request always sends a `User-Agent`
(`inlayr-feedback (+https://github.com/lowside/inlayr)`). GitHub's REST API
answers `403 Request forbidden by administrative rules` to *any* request without
one, regardless of credentials, and the Workers runtime does not add one to
inbound `fetch` calls — omitting it made every submission fail. Keep the header
when editing that call.

## Local development

```sh
npm run dev            # Vite dev server on :5173; /api/feedback returns 404
npm run build
npx wrangler dev       # serves the built assets + the real Worker on :8787
npx wrangler deploy --dry-run   # validates config and bundles without uploading
```

`npm run dev` is the fast inner loop and does not run the Worker, so the feedback
endpoint is unavailable there (the UI falls back to "Copy report"). Use
`wrangler dev` to exercise the endpoint locally; it reads `.dev.vars` for the
secrets and the Turnstile allowlist, for example:

```sh
# .dev.vars — git-ignored, never committed
TURNSTILE_SECRET=...
TURNSTILE_HOSTNAMES=localhost,127.0.0.1
GITHUB_TOKEN=...
```

## Before making the repository public

- [ ] **AGPL source link**: set `VITE_SHOW_SOURCE_LINK=true` in the Workers
  Builds build variables. This reveals the "Source" link in the app footer
  pointing to `https://github.com/lowside/inlayr`, satisfying AGPL-3.0 § 13 for
  network use. The constant defaults to `false` for private operation; do not
  ship it `true` before the repo is public.
- [ ] **Remove private-only docs**: audit `docs/` for any notes that reference
  private systems, internal tooling, or unreleased plans that should not be
  public. The current `docs/` directory is safe to publish as-is; check again
  before flipping visibility.
- [ ] **Confirm license compliance**: every runtime dependency is listed in
  `THIRD_PARTY_LICENSES.md` and its license text is in `public/licenses/`.
  Run `npm test` to verify the automated check passes.
- [ ] **Rotate any tokens**: if `VITE_CF_ANALYTICS_TOKEN`, `TURNSTILE_SECRET`,
  `GITHUB_TOKEN`, or any other token was ever committed to the repository,
  rotate it before making the repo public.
- [ ] **Verify no STEP/private-service references**: search the codebase for any
  mention of internal or paid services before publishing.
