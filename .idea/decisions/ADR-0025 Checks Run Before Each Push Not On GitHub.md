---
title: ADR-0025 Checks Run Before Each Push Not On GitHub
created: 2026-12-17
updated: 2026-12-18
tags: [adr, decision, testing, ci]
status: accepted
decision: Kairan's checks run on the computer that pushes, in the pre-push hook, and nowhere on GitHub; the owner pays for no build minutes
supersedes:
superseded_by:
---

# ADR-0025 Checks Run Before Each Push Not On GitHub

## Context

[[SPECS]] chose GitHub Actions for CI: the app's checks on Linux on every pull request and every push
to `develop` and `main`, and tateru's self-test on Linux, macOS and Windows. The repository is private
on GitHub's Free plan, where Actions minutes are a monthly allowance shared by every private
repository on the account.

On 2026-12-17 no job on pull requests #35 to #39 started: GitHub answered that "recent account payments
have failed or your spending limit needs to be increased". Path filters and a Linux-only self-test on
pull requests cut the cost, but only paying would get the jobs going again. The owner: "i dont want to
pay for anything, so delete these things that requires billing".

The pre-push hook already runs everything the app's workflow ran: lint, typecheck, the unit and browser
tests, the build and the Netlify check, from `.claude/team/checks.env`. Kairan's security gate refuses
`--no-verify` and a changed `core.hooksPath`, so Claude cannot push around it.

## Options

| Option | Pros | Cons |
|---|---|---|
| Keep GitHub Actions and pay | Checks on clean Linux machines, and the self-test on three systems, on every pull request | Costs money every month; the owner will not pay |
| Keep the workflows, cheaper, and wait for the allowance | Nothing to change once billing works | Jobs never start while billing is broken; every pull request shows failed checks |
| The pre-push hook alone, no workflows | Costs nothing; the same app checks still run before anything reaches GitHub | Only on the pushing computer, Windows here; a person who never set up the hooks can push unchecked; no macOS or Linux self-test |

The owner chose the pre-push hook alone.

## Decision

1. **No workflow on GitHub runs Kairan's checks.** `app.yml` and `selftest.yml` are removed.
   `release.yml` stays: tateru's self-test checks it, and its one job runs only in tateru's own
   repository, so here it never takes a runner.
2. **The pre-push hook is the check.** It runs lint, typecheck, `pnpm test` (unit and browser), the
   build and the Netlify check before every push, and writes the test reports.
3. **Tateru's self-test runs by hand**: `bash .claude/scripts/selftest.sh` from the root, after any
   change to a hook, a script or a workflow, as `CLAUDE.md` says, and before a pull request that
   changes one.
4. **A pull request is ready to merge when its push passed the hook.** GitHub shows no checks for it.
5. **A forgotten `.only` fails the checks on every computer.** Playwright's `forbidOnly` and Vitest's
   `allowOnly` used to follow the `CI` setting, which only GitHub set; without it, a stray `test.only`
   would have run one test and passed the push. Both are now fixed in the app's config.

## Consequences

- Nothing on GitHub costs money. Past pull requests keep their red marks from 2026-12-17; they never
  ran, and on the Free plan they never stopped a merge.
- Every check runs on Windows only. A fault that appears only on Linux or macOS, in the app or in
  tateru's hooks, is found later, if at all. Netlify builds on Linux, so a Linux-only build fault
  would show up at the first deploy.
- `shellcheck` and `sqlite3` are not on this laptop, so the self-test skips those checks here.
- Board refreshes take their test evidence from the pushing computer's `app/reports/`, not from
  GitHub's saved reports.
- `/upgrade` counts `selftest.yml` as tateru's and may offer it back: decline it.
- TSK-1F1F76 in [[Walking Skeleton]] and Phase 0's "in CI" exit criterion in [[ROADMAP]] were verified with
  GitHub on 2026-12-16. They now rest on the pre-push hook alone; `/ship` should read "in CI" that way.
- Revisit if the repository becomes public, where GitHub's runners cost nothing, or when the owner
  is willing to pay for runner minutes.

## Related

- Amended by: [[ADR-0027 App Checks On GitHub For Code Pull Requests]] (rules 1 and 4: GitHub checks a pull request that changes the app again)
- Changes: [[SPECS]] (the CI row) · `app/playwright.config.ts` and `app/vite.config.ts` (rule 5) · `app/README.md`
- Epics: none; the hooks come from tateru
