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
- The reviewer of a `next` PR may fix small defects itself: failing test first,
  push to the PR branch, and still merge once CI is green. It sends back only
  design problems or large fixes, and the same reviewer does the re-check.
- Reviewers do not rerun suites CI already passed on that head. They spend the
  time on their own inputs and on using the app.
- `next` does not require a branch to be up to date; CI runs on `next` after
  each merge. Builders do not rebase or merge `next` unless GitHub shows a
  conflict, and leave a PR alone once it is open, unless a reviewer sends it
  back.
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
- If your PR targets `staging` and `origin/staging` moved, rebase your branch
  onto it; do not reset. For `next`, rebase or merge only when GitHub shows a
  conflict.

## Hygiene

- No AI attribution anywhere: no `Co-Authored-By` trailers, no
  "Generated with …" lines in commits or PR text.
- Commit messages follow the existing conventional style (`feat:`, `docs:`,
  `ci:`, `chore:`) used in the history.
- Never print secret values from `gh secret list` or `.dev.vars`.

## Before fixing something, ask whether it should exist

A problem that has already cost time is not automatically worth more time. When a
thing repeatedly causes trouble — a flaky test, a check that keeps needing
retries, a warning nobody acts on, a workaround that keeps growing, a step that
has failed review more than once — the first question is **"should we be doing
this at all?"**, not "how do we make it work?".

Ask it out loud, once, before spending another round on the mechanics:

- **Who does this protect, and what actually goes wrong without it?** Name the
  failure it prevents. If the answer is "nothing we have seen", it is a guess.
- **Has it ever done its job?** A test that has never caught a regression, a check
  that has never blocked a real defect, a warning nobody has changed a decision
  over — those are costs with no observed benefit.
- **Is the cost bounded?** If the fix needs retries, special cases, a second
  attempt at the fix, or a proof that the fix works, that is evidence the thing
  is wrong rather than the code. Say the total cost so far in the PR or the issue:
  rounds of review, CI failures, and whether it has blocked anything real.
- **What is the cheap version?** Delete it, make it observe without asserting,
  do it once by hand, or move it into CI where the cost is paid centrally. Prefer
  the option that removes the problem over the one that tames it.
- **Only then, if it should exist, ask how.** A second attempt at the same fix
  needs a stated reason why the first was wrong, not a stronger retry.

Record the answer where the next person finds it: in the PR, the issue or the
spec. "We considered removing this and kept it because X" is worth more than a
better implementation of something that should not have existed.

This applies to tests, checks, warnings, specs, and features alike. It does not
mean abandoning hard problems: a genuine bug with a reproduced failure is not a
"problem that keeps causing issues", it is a defect, and it gets fixed.

## Specs and tests

- `docs/specs/` and `docs/decisions.md` are authoritative. Read the spec
  before implementing and update it in the same PR when behaviour changes.
- Project-file format changes bump the version, need a migration and a
  round-trip test.
- UI changes need an e2e assertion and a look at the running app.

### Tests that measure the clock

A test that asserts a wall-clock duration is a test of which machine ran it, not
of the code. Do not add one.

- **Never assert an elapsed time.** `expect(timing).toBeLessThan(...)` on a
  measured duration is banned, including on a locally quiet machine: CI is shared
  and its speed varies by more than any regression you would care about.
- **What the test was probably for.** Assert the outcome instead: the size of
  what came back (`wall.triangles` is 100,000), the budget rule that bounds the
  work (a 600-facet wall is found, a 700-facet one refused), and that the work
  reports itself when slow (the "measuring the wall" message appears and can be
  cancelled). None of those need a stopwatch.
- **If a performance property genuinely must be guarded**, guard the property,
  not the clock: bound the work (a facet or point budget), or compare against
  another measurement taken in the same run on the same machine (a ratio), and
  say what regression the bound would still catch. A ratio in the same run is
  acceptable; an absolute millisecond limit is not.
- **Measuring to report is fine.** A probe that logs timings
  (`console.log('3MF', { pocketMs, writeMs })`) or a script under `test/tmp-*` is
  allowed and useful while you work. It must not become an assertion and must not
  be committed as a test.
- **A wall-clock test that already exists and flakes should be deleted, not
  tuned.** Retries, best-of-N and widened limits do not fix it; they only hide
  which half is lying. If it has spent more than one review round without
  catching a real regression, remove it and replace it with an outcome or budget
  assertion.
