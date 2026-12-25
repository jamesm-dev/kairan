---
title: ADR-0027 App Checks On GitHub For Code Pull Requests
created: 2026-12-18
updated: 2026-12-25
tags: [adr, decision, testing, ci]
status: accepted
decision: GitHub runs the app's checks on Linux for every pull request that changes the app, within the free allowance; a docs-only pull request starts nothing, and the pre-push hook stays
supersedes:
superseded_by:
---

# ADR-0027 App Checks On GitHub For Code Pull Requests

## Context

[[ADR-0025 Checks Run Before Each Push Not On GitHub]] took every check off GitHub on 2026-12-17. No
job would start ("recent account payments have failed or your spending limit needs to be increased"),
and the owner would not pay. Since then pull requests show no checks, while the pre-push hook still
runs all of them on the laptop.

The owner, 2026-12-18: "why is there no more CIs and tests for my feat PRs? I want to run checks for
it, skip the docs". Asked how, they chose GitHub's own machines within the free allowance.

GitHub Free includes $12 of compute a month for private repositories, about 2,000 minutes on a
standard Linux runner, according to GitHub's billing documentation on 2026-12-18. The app's job took
11.5 and 13.4 minutes in its last two runs (2026-12-16 and 17), so about 150 runs fit in a month.

## Options

| Option | Pros | Cons |
|---|---|---|
| GitHub's Linux machines, within the free allowance | Checked apart from the laptop, on Linux as Netlify builds, and shown on the pull request | Starts only once the billing hold is cleared, which may need a card on file; past about 150 runs a month it costs |
| The laptop's pre-push result posted on the pull request | No GitHub billing at all | The laptop reports its own result, still on Windows only |
| A GitHub runner on the laptop | Uses no running time | The laptop must be on; by some reports a billing hold stops it too |

The owner chose GitHub's machines.

## Decision

1. **`app.yml` comes back, for pull requests only**: install, lint, typecheck, unit tests, browser
   tests, the build and the Netlify check, on `ubuntu-24.04`, for at most 20 minutes. A new push to
   the pull request cancels the run before it.
2. **A pull request that changes only notes starts no run**: the plan (`.idea/`), the board
   (`.management/`, except the dashboard's contract, which the tests read), tateru's tools (`.claude/`,
   `.githooks/`), `release.yml`, the root's Markdown and `app/README.md`.
3. **No run on a push to `develop` or `main`**: a merge is the tree its pull request already checked.
4. **The rest of ADR-0025 stands**: the pre-push hook runs every check before each push (rule 2), the
   self-test runs by hand and `selftest.yml` stays off GitHub (rule 3), and a stray `.only` fails
   everywhere (rule 5).
5. **A pull request that changes the app is ready when its push passed the hook and GitHub's check is
   green.** While a billing hold stops the run from starting, the hook alone decides, as under
   ADR-0025 rule 4.

## Consequences

- No run starts until the owner clears the billing hold under Settings, Billing and plans on GitHub:
  a failed payment, or a limit of $0. Until then each run fails before it starts, as on 2026-12-17,
  and stops nothing, since no branch rule requires it.
- Linux faults show on the pull request again, before Netlify finds them at a deploy.
- Board refreshes take test evidence from GitHub's saved reports again when a run passed, and from the
  laptop otherwise.
- A month with more than about 150 runs would cost money: GitHub's example rate for a standard Linux
  runner is $0.006 a minute.
- Revisit if a month's allowance runs out, or if the repository becomes public.
- 2026-12-25, revisited: the repository went public on 2026-12-24, so runs start and cost nothing, as
  GitHub's standard runners are free for a public repository. The decision stands. Every run from #73
  to #79 failed on a fault only Linux shows: a false alarm in one unit test, fixed in #79, and then a
  Dashboard date written with a comma, fixed in #80, whose run passed (run 51687932111). #73 to #79 merged
  with that red check, against rule 5. A public repository's branch rules can now require this check,
  which is the owner's choice.
- 2026-12-25, at the owner's yes: the job gets at most 30 minutes, not rule 1's 20. A whole run takes
  about 20 minutes, the unit tests alone 7 to 11 on GitHub's machines, and two runs on #80 were stopped
  at the limit partway through the browser tests, cancelled rather than failed. On a public repository
  the longer limit costs nothing.

## Related

- Amends: [[ADR-0025 Checks Run Before Each Push Not On GitHub]] (rules 1 and 4)
- Changes: [[SPECS]] (the CI row) · `.github/workflows/app.yml` · `app/README.md` · the comments in `app/playwright.config.ts` and `app/vite.config.ts`
- Epics: [[Walking Skeleton]]
