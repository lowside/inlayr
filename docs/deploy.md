# Deploying inlayr on Cloudflare Workers

inlayr is a mostly-static Vite bundle. Cloudflare Workers serves the `dist/`
output through its static-assets router and runs one small Worker script
(`src/worker/index.ts`) that turns the in-app feedback form into a GitHub issue.
Deployment uses **Workers Builds**, not Pages.

> **History:** before Workers, the same bundle deployed as a Cloudflare Pages
> project with the feedback endpoint as a Pages Function
> (`functions/api/feedback.ts`, now `src/worker/feedback.ts`). Only the Workers
> project exists today; an old Pages project would serve the bundle without a
> feedback endpoint.

## Branch model: `main` is production, `staging` is integration

Workers Builds has exactly one production branch; only that branch runs the
Deploy command and serves the production custom domain. Every other branch
(including `staging`) builds a Preview instead.

- **`main`** — production. By policy the only thing that merges into it is a
  `staging` release PR. GitHub requires the `test`, `e2e` and `release-order`
  checks on `main` (see "Main branch protection"). Set `main` as the
  Worker's Builds → Production branch setting.
- **`staging`** — the integration branch every feature PR targets. Pushing to it
  (or opening a PR against it) produces a Preview, which the custom-domain
  preview hostname serves at `staging.test.inlayr3d.com`.

Releases are **`staging`-to-`main` pull requests merged with a merge commit**:
the release workflow bumps the version on `staging`, tags it, and opens the
`staging -> main` PR; merging that PR with a merge commit deploys to
production. The merge commit is not cosmetic — it is what keeps `staging` an
ancestor of `main`, so the next release PR carries only its own bump commit
instead of replaying every earlier release. CI runs on pushes to both branches
and `next`, and on pull requests against **any** branch.

[`next`](../CONTRIBUTING.md#the-next-branch) is a second integration branch that
reaches production only through `staging`. It needs the settings under
[`next` branch protection](#next-branch-protection).

## Main branch protection

As configured today (`branches/main/protection`):

- **Require status checks to pass**: `test` and `e2e`, with **branches must be
  up to date** on.
- **No pull-request requirement and no review requirement.**

A separate ruleset, "main requires release order", also requires
`release-order` from GitHub Actions, with no bypass. CI issues that check only
on pull requests into `main`, and it passes only when the head is this
repository's `staging` branch (`scripts/stack-order.mjs`). Required checks
apply to direct pushes too, so a commit that has not passed them is rejected.

Those three checks are the entire gate for a production deploy, which is also
the whole safety argument for `auto_merge` below: auto-merge is not a review
step. Merging with a merge commit remains a convention: none of these checks
enforces it.

## `next` branch protection

A repository admin applies these once; CI does not. In order:

1. Land the workflow on `staging`, then create `next` from `staging`.
2. In Settings → Rules → Rulesets, add an active branch ruleset for exactly
   `refs/heads/next`, with no bypass actors:
   - **Restrict deletions**. The repository deletes head branches on merge, so
     the first batch PR would otherwise delete `next`.
   - **Block force pushes**.
   - **Require a pull request**, zero approvals (author and reviewer agents may
     share one GitHub identity), merge methods **merge** and **squash**.
   - **Require status checks**: `test`, `e2e` and `next-order`, each from GitHub
     Actions (app 15368), with **branches must be up to date** off (CI runs on
     `next` after each merge). `next-order` can be selected once one PR into
     `next` has run it.

Leave the `staging` and `main` rules as they are, and do not add `next-order`
to them. Because author and reviewer agents can share credentials, GitHub does
not enforce who merges: that is the rule in [`AGENTS.md`](../AGENTS.md).

## Stack merge protection

For [ordinary stacked PRs](../CONTRIBUTING.md#stacked-prs), the CI workflow
alone is **not** enforcement. The following is an opt-in setup for a repository
admin, not a change made by CI. GitHub reports checks on a head commit, so a
green `test` and `e2e` from a feature base can survive a retarget. Each destination
has a separate required context that waits for both jobs in the same PR run.
The order check reads live PR state and all previous feature bases, including
parents' own histories. Each must identify exactly one same-repo PR merged
into `staging` or `next`, whose **merge result** is present in the base snapshot
tested.
Missing, reused or ambiguous refs, incomplete history and API errors fail closed.

GitHub [native stacks](https://docs.github.com/en/pull-requests/reference/stacked-pull-requests)
allow atomic group merges and evaluate trunk rules, but
[Unstack](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/managing-stacked-pull-requests#unstacking-from-the-github-website)
removes their merge requirements. Don't link these PRs into a native stack.

### Activation and rollback

1. Keep the children draft with auto-merge off. Land the workflow on `staging`
   first. Existing PRs don't get checks retroactively. Trigger a fresh run on
   **each** open staging PR (edit the PR or update its branch); confirm
   `stack-order` succeeds on unrelated PRs and the bottom layer before requiring
   it. Never substitute a rerun of an old workflow. For existing feature bases
   that predate this workflow, bring `staging` into the bottom branch, then
   sync each child from its parent, bottom up, without rewriting history.
2. In Settings → Rules → Rulesets, **add** an active branch ruleset only for
   the exact parent refs (for #45 → #46 → #47: `lowside/pub/05-lifecycle` and
   `lowside/pub/06-usability`). No bypass. Require a PR (zero approvals) and
   status checks `test`, `e2e`, `stack-fixup` from GitHub Actions (app 15368).
   Do not target the whole `lowside/pub/` prefix. This blocks direct updates
   too: use a maintenance PR as above, e.g. from
   `stack-fix/lowside/pub/05-lifecycle` to `lowside/pub/05-lifecycle`. Such a
   sync PR can seed a successful `stack-fixup` before enabling the rule.
3. On **staging only**, append `stack-order` (GitHub Actions) to required
   checks on ruleset **29453792**. Preserve `test`, `e2e`, both existing flags
   (strict and do-not-enforce-on-create off), and the sole always-allow release
   app (Integration 6206074). Do not extend that bypass to parent branches.
   To guard against redirecting a child to production too, add a separate
   `main`-only ruleset requiring `release-order` (GitHub Actions, no bypass)
   after a staging-to-main release PR has seeded that check. Leave classic
   `main` protection intact.
4. Check the effective rules and the PR merge boxes before leaving draft:
   #45 and unrelated staging PRs retain their usual path; #46 and #47 must
   show required `stack-fixup` blocked, even with green builds. After #45
   lands, #46 needs a new staging run; #47 still waits for #46. Keep each
   parent ref covered until its children have moved off it. Include future
   exact parent refs before opening their children; never reuse stack names.
5. Roll back in reverse with children back in draft and auto-merge off:
   remove only the new `release-order` rule if added, only `stack-order`
   from 29453792, then the new parent ruleset. Leave existing protections
   and the release app intact. Remove requirements **before** reverting CI.

Like the existing build checks, these are read-only `pull_request` jobs, not
privileged code or an independent GitHub App. Review workflow changes: pinning
the source app does not distinguish jobs with identical names. Do not reuse a
head SHA across different PRs or start a new stack with an already approved
staging head: a required check is not a per-PR lock. Run the offline policy
cases with `npm test -- test/stack-order.test.ts`.

## Release history

Merge commits are what make `staging` a strict ancestor of `main` at every
release. One release broke that: PR #6 ("Release v0.1.1") was squash-merged, so
`main` gained a single-parent commit, `staging` was no longer an ancestor of
`main`, and the `v0.1.1` tag pointed at a commit unreachable from production
history. The trees were identical, so production content was right; only the
ancestry was broken.

The repair was a **direct `staging`-into-`main` sync merge** — PR #11, merged
2026-12-14 with a merge commit: it added the ancestry edge without changing a
file, so `staging` is again an ancestor of `main` and every later release PR
carries only its own bump commit. Nothing was rewritten: no force-push to either
branch, no re-tagging. The `v0.1.1` tag still points at `db050e5` on the
`staging` history, which that merge made reachable from `main`.

## Automated updates

`.github/dependabot.yml` asks Dependabot for grouped npm updates **weekly**,
targeting **`staging`**. `.github/workflows/dependabot-auto-merge.yml` enables
auto-merge (`gh pr merge --auto --squash`) for **patch and minor** bumps once CI
is green; a **major** bump is left open for a human to review. Squash is fine
here — a dependency bump has no history that a later release PR needs to share.

Three dependency PRs (#1–#3) landed directly on `main` on 2026-12-14, before
`target-branch` moved to `staging`; they are the only PRs that bypassed the
branch model above.

## Releasing

Run **Actions → Release → Run workflow** on `staging`:

| Input | Default | Meaning |
|---|---|---|
| `version` | `patch` | `patch`, `minor`, `major`, or an explicit semver such as `1.2.0`. Stable promotion requires a version without a prerelease or build suffix. |
| `prerelease` | `false` | Keep the GitHub Release as a pre-release after merge. When false, promote it to stable after the release PR merges. |
| `auto_merge` | `false` | Enable auto-merge on the `staging -> main` PR it opens. |

The workflow commits the bump to `staging`, tags it, records the selected
release intent as a 90-day Actions artifact, creates the GitHub Release as a
pre-release, and opens the `staging -> main` PR. With `auto_merge` set it
enables merge as the Release GitHub App (see below), so the PR merges once
`main`'s requirements are satisfied.

A push to `main` runs **Promote release**. It requires the matching merged
staging-to-main PR, the original tag at the PR head, an identical merged tree,
and an unexpired intent artifact from the Release workflow run that created
that commit. A stable-intent release becomes stable; an intentional pre-release
stays a pre-release. Stable versions and the existing Latest tag must be
`vMAJOR.MINOR.PATCH`; promotion only sets Latest when the version exceeds the
existing Latest, and serialized promotion runs prevent older releases or retries
from moving Latest backwards. Other actors that edit releases concurrently are
not serialized by this workflow. It does not run code from an unmerged PR.

If promotion fails, inspect its Actions run and correct the underlying issue,
then rerun that run. Intent artifacts expire after 90 days; after expiry a
maintainer must verify the release and promote it manually rather than
reconstructing intent from editable PR text. A full promotion queue (100
pending runs) also needs a cancelled run retried. Promotion does not prove
that Cloudflare deployed successfully.

`auto_merge` is only safe while `main` requires the `test`, `e2e` and
`release-order` checks and requires branches to be up to date: auto-merge is not
a review step, so whatever `main` requires is the entire gate. Remove those requirements and a release run
with `auto_merge` merges `staging` into production unchecked.

The merge must be a **merge commit, not a squash or a rebase**. The workflow
passes `--merge` to `gh pr merge`, but the merge method is also selected in the
GitHub UI, and the UI is where a manual squash can undo the invariant (it did,
for PR #6 — see "Release history"). Because a squash makes `main` diverge from
`staging`, every later release PR would replay history and conflict; the merge
commit keeps `staging` an ancestor of `main`, so each release PR carries only
its bump commit. If squash merges are enabled repository-wide, merge release
PRs from the workflow or pick "Create a merge commit" by hand.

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
     `ci.yml` job names), and `stack-order` once the activation steps in the
     "Activation and rollback" section are done. The live ruleset (id 29453792,
     "staging requires CI") carries `test`, `e2e` and `stack-order` as its
     status checks; its bypass list is the release app, always-allow, matching
     the step above. **Block force pushes** and **Restrict deletions** are
     recommended and not yet enabled: without them `staging` can be force-pushed
     or deleted by anyone with write access, which
     matters because a released tag lives only on that branch. Add **Require a
     pull request before merging** if feature work should reach `staging` only
     through PRs; the app bypasses it either way.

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

`WORKERS_CI_COMMIT_SHA` is injected by Workers Builds; the version string in the
More drawer uses it for the short SHA (falling back to `git rev-parse` locally).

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
| `VITE_SHOW_SOURCE_LINK` | Optional | Build | `true` reveals the AGPL §13 source link in the More drawer. Set in production: the repository is public and the link is part of the licence obligation. |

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

## Crawlers: robots.txt and sitemap.xml

Two static files ship from `public/` and need no routing or Worker change —
the asset router serves them at the root with content types from the file
extension:

- `/robots.txt` (`public/robots.txt`) — RFC 9309 crawl policy: a neutral
  `User-agent: *` group with `Content-Signal: ai-train=no, search=yes,
  ai-input=no` (contentsignals.org: search only, no AI input or training),
  `Allow: /` and `Disallow: /api/` (longest match wins, so the JSON API stays
  out of indexes while every document is crawlable), plus the owner's AI
  policy (open question 20): search crawlers `OAI-SearchBot` and
  `Claude-SearchBot` mirror the `*` group, training crawlers `GPTBot`,
  `ClaudeBot` and `Google-Extended` are `Disallow: /`.
- `/sitemap.xml` (`public/sitemap.xml`) — Sitemaps 0.9 `urlset` with the
  canonical app URL; the app is a single page, so that is its only entry
  today. `robots.txt` already carries its `Sitemap:` line for that URL (spec
  0030: a sitemap is referenced whenever one exists), and the pair carries
  mirror comments so a new public page gets its `<url>` entry in
  `sitemap.xml`.

Before these files existed, both paths fell through
`not_found_handling: "single-page-application"` and answered `index.html` as
`200 text/html` — wrong content type for both protocols. Changes to either
file are pinned by `test/served-files.test.ts` (directives, `<loc>` list, and
the robots/sitemap agreement check).

## Routing

`wrangler.jsonc` sets:

- `assets.directory: "dist"` — the bundle the build command writes.
- `assets.not_found_handling: "single-page-application"` — unmatched navigation
  requests get `index.html` with a `200`.
- `assets.run_worker_first: ["/api", "/api/*", "/"]` — API routes and the
  document invoke the Worker script first. The bare `/api` is listed separately
  because, unlike a Pages `_routes.json`, `"/api/*"` does not match `/api`
  itself; without it `/api` would fall through to the SPA fallback. `/` runs
  the Worker so it can negotiate `text/markdown` for agents (spec 0031) while
  browser requests pass through to the asset unchanged; everything else is
  served by the asset router, which keeps asset requests free and unlimited
  ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)).
  Keep this list narrow: Worker-routed requests are billed as Worker
  invocations, and on the free plan exhausted Worker quota surfaces as 429s
  on the routed paths instead of an asset fallback.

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
   `src/app/feedback-form.ts`. A token's action is baked in at render time, so changing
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
**outbound** `fetch` calls — the header matters on the request the Worker sends
to `api.github.com`, and omitting it made every submission fail. Keep the header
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

## Repository visibility

The repository is **public** since 2026-12-14 and the AGPL §13 source link is
live: `VITE_SHOW_SOURCE_LINK=true` is set in the Workers Builds build variables,
and the deployed bundle carries a "Source" link to
`https://github.com/lowside/inlayr` in the More drawer.

Already done, recorded so nobody repeats it:

- [x] **AGPL source link** — live since `v0.1.1`; keep it set.
- [x] **Private-only material removed** from `docs/` — the tree was audited on
  2026-12-14 and contains no private systems, internal tooling or unreleased
  plans.
- [x] **License compliance** — every runtime dependency is listed in
  `THIRD_PARTY_LICENSES.md` and its text is in `public/licenses/`, pinned by
  `test/licenses.test.ts`.
- [x] **No STEP/private-service references** in the published tree (checked
  2026-12-14).

Still live:

- [ ] **Rotate any token** that was ever committed (`VITE_CF_ANALYTICS_TOKEN`,
  `TURNSTILE_SECRET`, `GITHUB_TOKEN`, or any other). Public history is
  permanent, so a leaked value has to be replaced, not just deleted.
- [ ] **Re-audit new documentation** before adding it: anything describing
  private systems, internal tooling, credentials or unreleased plans stays out
  of this repository.
- [ ] **Contribution guidance is published**: `CONTRIBUTING.md` states the
  branch model, the four checks CI runs, the pinned documentation phrases, and
  the CLA. Keep it in step with `ci.yml` and `.agents/play-probes.sh`.
