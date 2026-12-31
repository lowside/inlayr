# AGENTS.md — inlayr

Rules for unattended agents working in this repo. Read CONTRIBUTING.md for the
branch model and `.agents/play-profile.md` for app-start, fixtures and doctrine
conventions; do not repeat them here.

Product direction is in `docs/charter.md`; planned work is in `docs/roadmap.md`.

## Verify before reporting done

- Run `make check` (typecheck + unit + build) plus the e2e files your change
  affects (`npm run test:e2e -- test/e2e/<name>.test.ts`) before reporting any
  change finished. Both must pass on the branch you hand over.
- The full e2e suite runs in CI and must be green.
- `make check` is the documented pre-commit gate.
- Install the Playwright browser once with `npx playwright install chromium`.

## PR checklist

Every PR author must:

- Identify the relevant roadmap item(s); update `docs/roadmap.md` when scope
  or status changes, and mark shipped items done in the same PR. PRs into
  `next` do not edit it: state the item and status change in the PR body
  (see [Branches and merging](#branches-and-merging)).
- Update affected specs, README, Help and other user-facing docs when behavior
  or copy changes; keep ADRs and open questions consistent when decisions change.
- If no docs or roadmap update is warranted, explain why in the PR body or
  checklist.
- If the PR changes what the app looks like or how a surface behaves — layout,
  styling, dialogs, controls, states — attach or embed rendered screenshots of
  the changed surface, including the relevant state (before/after when that
  contrast clarifies the change), with a brief note on how the state was set
  up. If the PR has no meaningful visual change, say so instead: screenshots
  are not applicable.

## Scratch files

- Put scratch files, probe scripts and debug tests under `test/tmp-*` or
  `.tmp/` inside your own worktree and delete them before committing.
- Never leave `zz-dbg` tests in `test/e2e`.

## Branches and merging

- Branch from `staging` and open PRs into `staging`, unless the task names
  `next`; then branch from `next` and open the PR into `next`. Never `main`.
- Never merge your own PR.
- `next` only: a fresh reviewer agent, one that took no part in writing the PR,
  may merge it once it has reviewed the diff and `test`, `e2e` and `next-order`
  are green on the current head.
- `staging` and `main` stay with the owner. No agent merges into them or enables
  auto-merge on a PR that targets them.
- PRs into `next` do not edit `docs/roadmap.md`. The batch updates it once, in
  a PR into `next` that changes only that file, opened just before the batch PR.
  A sync of `staging` into `next` may carry `staging`'s roadmap edits.
- The batch PR from `next` to `staging` is merged with a **merge commit**, never
  squashed or rebased.

## Git

- Force-push and `git reset --hard` are fine only on your own feature branch
  in your own worktree — never on `next`, `staging` or `main`.
- If your PR's base branch (`origin/staging` or `origin/next`) moved, rebase
  your branch onto it; do not reset.

## Hygiene

- No AI attribution anywhere: no `Co-Authored-By` trailers, no
  "Generated with …" lines in commits or PR text.
- Commit messages follow the existing conventional style (`feat:`, `docs:`,
  `ci:`, `chore:`) used in the history.
- Never print secret values from `gh secret list` or `.dev.vars`.

## Specs and tests

- `docs/specs/` and `docs/decisions.md` are authoritative. Read the spec
  before implementing and update it in the same PR when behaviour changes.
- Project-file format changes bump the version, need a migration and a
  round-trip test.
- UI changes need an e2e assertion and a look at the running app.
