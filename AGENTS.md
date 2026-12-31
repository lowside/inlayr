# AGENTS.md — inlayr

Rules for unattended agents working in this repo. Read CONTRIBUTING.md for the
branch model and `.agents/play-profile.md` for app-start, fixtures and doctrine
conventions; do not repeat them here.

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
  or status changes, and mark shipped items done in the same PR.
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

## Git

- Force-push and `git reset --hard` are fine only on your own feature branch
  in your own worktree — never on `staging` or `main`.
- If `origin/staging` moved, rebase your branch onto it; do not reset.
- Do not merge your own PR. A human merges.
- Branch from `staging` and open PRs into `staging`, not `main`.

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
