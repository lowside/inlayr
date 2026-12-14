# Contributing to inlayr

inlayr is a browser app that projects SVG artwork onto flat faces of an STL or
3MF model and exports print-ready inlay bodies. Small, focused changes are
welcome. This page covers what CI runs and how change reaches production.

## Before you start

- Node 24 ([`.nvmrc`](.nvmrc)); `package.json`'s `engines` also accepts 22.22+
  and 26+.
- `npm ci` once, then `npm run dev` for the app at <http://127.0.0.1:5173/>.
- Read the spec your change touches: `docs/specs/0001`…`0026` are the acceptance
  criteria, and `docs/decisions.md` records the architecture decisions that must
  not be re-litigated silently.

## Branch model

| Branch | Role |
|---|---|
| `main` | Production. Deployed by Workers Builds to <https://inlayr3d.com>. Only `staging`-to-`main` **release** PRs merge into it, with a **merge commit**. |
| `staging` | Integration. Every feature PR targets it and gets a preview build at `staging.test.inlayr3d.com`. |

1. Branch from `staging` (not `main`).
2. Open your PR **against `staging`**.
3. A maintainer cuts a release by running the Release workflow, which opens a
   `staging`-to-`main` PR. See [`docs/deploy.md`](docs/deploy.md).

Do not squash- or rebase-merge a release PR: the merge commit is what keeps
`staging` an ancestor of `main`.

## The four checks CI runs

`.github/workflows/ci.yml` runs `typecheck`, `npm test`, `npm run build` and
`npm run test:e2e`. Locally:

```sh
npm run typecheck     # tsc --noEmit
npm test              # Vitest unit tests (fast, no browser)
npm run build         # copy-licenses → tsc --noEmit → vite build
npm run test:e2e      # Playwright suites (install once: npx playwright install chromium)
```

`main` requires the `test` and `e2e` jobs to pass on an up-to-date branch.

## Documentation phrasing that CI pins

`.agents/play-probes.sh` runs inside the `test` job and fails the build when a
pinned phrase disappears. It exists so documentation cannot silently drift from
behaviour that a play review depends on. If you reword one of these lines,
update the probe in the same PR:

| Pinned text | File | Probe checks |
|---|---|---|
| `no seat allowance` | `docs/specs/0002-pocket-export.md` | ADR-0011 semantics |
| `one body per visible, non-zero-depth group` | `README.md` | per-group body policy |
| `Draft preview` | `README.md` | ADR-0004 default |
| `Undo for boolean results` | `docs/roadmap.md` | undo scope |
| `All groups` | `README.md` | default placement scope |
| `intersect` | `src/core/geometry.ts` | ADR-0002 inward semantics |

The element-id probes (`#model`, `#svg`, `#view`, …) fail when an id the play
profile names is renamed. `.agents/play-profile.md` documents the play-review
scenarios and the ids they rely on.

Run the probes directly with `bash .agents/play-probes.sh`.

## Licence

inlayr is AGPL-3.0-only. Contributors agree to [`CLA.md`](CLA.md) before a PR is
merged. New runtime dependencies need a licence text in `licenses/`, a row in
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md), and the mapping in
`scripts/copy-licenses.mjs`; `test/licenses.test.ts` enforces the rest.
