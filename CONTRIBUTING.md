# Contributing to inlayr

inlayr is a browser app that projects SVG artwork onto flat faces of an STL or
3MF model and exports print-ready inlay bodies. Small, focused changes are
welcome. This page covers what CI runs and how change reaches production.

## Before you start

- Node 24 ([`.nvmrc`](.nvmrc)); `package.json`'s `engines` also accepts 22.22+
  and 26+.
- `npm ci` once, then `npm run dev` for the app at <http://127.0.0.1:5173/>.
- Read the spec your change touches: [`docs/specs/`](docs/specs/) holds the
  acceptance criteria, and `docs/decisions.md` records the architecture decisions that must
  not be re-litigated silently.

## Branch model

| Branch | Role |
|---|---|
| `main` | Production. Deployed by Workers Builds to <https://inlayr3d.com>. Only `staging`-to-`main` **release** PRs merge into it, with a **merge commit**. |
| `staging` | Integration. Feature PRs target it by default and get a preview build at `staging.test.inlayr3d.com`. |
| `next` | Long-lived batch branch for unattended agent work. Reaches `staging` through one batch PR, merged with a **merge commit**. |

1. Branch from `staging` (not `main`).
2. Open your PR **against `staging`**.
3. A maintainer cuts a release by running the Release workflow, which opens a
   `staging`-to-`main` PR. See [`docs/deploy.md`](docs/deploy.md).

Do not squash- or rebase-merge a release PR: the merge commit is what keeps
`staging` an ancestor of `main`.

### The `next` branch

Use `next` only when the task says so: branch from it and open the PR against
it. Each PR gets a preview link; `test`, `e2e` and `next-order` must pass.

| Target | Who merges |
|---|---|
| `next` | A fresh reviewer agent that did not write the PR, or the owner. |
| `staging`, `main` | The owner. |

- A reviewer of a `next` PR may fix small defects itself (failing test first,
  pushed to the PR branch) and still merge once CI is green. It sends back only
  design problems or large fixes, and does the re-check itself.
- Reviewers do not rerun suites CI already passed on that head; they test their
  own inputs and use the app.
- A `next` PR need not be up to date with `next`; CI runs on `next` after each
  merge. Do not rebase or merge `next` into your branch unless GitHub shows a
  conflict, and leave an open PR alone unless a reviewer sends it back.
- PRs into `next` do not edit `docs/roadmap.md`. State the roadmap item and
  status change in the PR body. Just before the batch PR, one PR into `next`
  that changes only the roadmap records the whole batch.
- To bring `staging` into `next` (Dependabot and release commits land on
  `staging`), branch from `next`, merge `origin/staging`, and open a PR into
  `next`. Merge it with a **merge commit**.
- The batch PR is `next` into `staging`, merged with a **merge commit**. A
  squash or rebase would make every later batch replay and conflict.

### Stacked PRs

Start the bottom PR against `staging`. For each dependent change, use a
**new, unique** branch and open a draft PR against the preceding PR's branch.
Have a maintainer [protect each parent](docs/deploy.md#stack-merge-protection)
before making children ready. These are ordinary, individually merged PRs,
not a GitHub native stack. Reserve `stack-fix/` for parent maintenance.

- `test` and `e2e` run on all PR bases, including drafts and base edits. Only
  `main`, `staging` and `next` pushes also run CI. A red `stack-fixup` on a dependent
  PR is intentional: review the diff, **do not merge it into its parent**.
- Land the bottom PR in `staging`, then retarget its immediate child to
  `staging` if GitHub hasn't already. Wait for fresh `test`, `e2e` and
  `stack-order`. Repeat one layer at a time. A stack on `next` lands the same
  way, with `next` as the bottom base and `next-order` as the check. A squash is fine: resolve any
  conflicts against `staging` and review the resulting diff.
- `stack-order` checks previous feature bases in GitHub's PR history. Closing
  a parent, editing the description or changing the base twice doesn't free
  its child. Reopen and land the parent; if the stack was abandoned, extract
  independent work onto a new branch and PR. For stale CI, start a **new**
  run by editing the PR or pushing the updated head, not by retrying an old
  run. If a parent needs changes while protected, use a same-repo PR from
  `stack-fix/<full-parent-branch>` into that parent.

## The four checks CI runs

`.github/workflows/ci.yml` runs `typecheck`, `npm test`, `npm run build` and
`npm run test:e2e`. Locally:

```sh
npm run typecheck     # tsc --noEmit
npm test              # Vitest unit tests (fast, no browser)
npm run build         # copy-licenses → tsc --noEmit → vite build
npm run test:e2e      # Playwright suites (install once: npx playwright install chromium)
```

Locally, run only the e2e files your change affects:
`npm run test:e2e -- test/e2e/<name>.test.ts`. CI runs the full suite in four
parallel `e2e-shard` jobs; the `e2e` job passes only if all four succeed. A PR
that changes only `*.md` files and images under `docs/` skips the browser suite;
the jobs still run and report success, and `test` runs as usual.

`main` requires `test`, `e2e` and `release-order` to pass, on an up-to-date branch.

`.github/workflows/slicer.yml` also slices two exports with OrcaSlicer. It is
advisory: a red `slicer-gate` does not block a merge, but read its warning. See
[slicer compatibility](docs/slicer-compatibility.md#automated-check-orcaslicer-in-ci).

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
