---
title: Disclosure Terms And Operations
created: 2026-12-24
updated: 2026-12-24
tags: [epic, security]
status: planned
theme: Growing Past V1
phase: 6
sources: [Security Policy And Operations]
---

# Disclosure Terms And Operations

## Outcome

A company's security review finds what it reads before the app: how to report a problem, terms to sign,
backups known to restore, secrets that can be replaced, and plain answers to its usual questions.

## Acceptance criteria

- [ ] SECURITY.md in the repository and /.well-known/security.txt on the site say how to report a vulnerability, what happens next and how soon (1 pts) ^tsk-a79231
- [ ] Terms of service, a privacy notice for the published site and a data processing agreement, written or approved by whoever runs Kairan, are linked from every page (3 pts) ^tsk-dd9f16
- [ ] The published database is backed up every day and a restore into an empty database is tested every month, with the last test's date shown to the site admin (3 pts) ^tsk-e50973
- [ ] TEAM_KEY_SECRET, which seals each team's AI key among other things, can be replaced without losing anything sealed: old seals are read, new ones written, then the old secret retired (3 pts) ^tsk-e91eb9
- [ ] Only the published address serves the app: old Netlify deploys are removed or locked, and the release checklist checks it (1 pts) ^tsk-e96b5d
- [ ] A short security overview page answers what a company's review asks: where data lives, who can read it, what the AI sees, and how access ends (2 pts) ^tsk-e98e36

## Approach

The monthly restore test reuses the restore command and its check
([[ADR-0039 A Full Copy Of A Team And Its Restore]]). Replacing the secret keeps two secrets for a while and
records which one sealed each value. The terms are the owner's to write or approve; this epic only puts
them in place.

## Dependencies

- Blocked by: [[Safe To Rely On]] (the full copy and its restore)

> [!warning] Risks
> - The terms wait on the owner and maybe a lawyer. Early sign: the first company asks for a data
>   processing agreement before one exists.
> - A secret replaced in the wrong order loses every team's key. Early sign: no test reads a value sealed
>   under the old secret after the new one is in.

## Related

- Theme: [[Growing Past V1]]
- From: [[Security Policy And Operations]]
- Decisions: [[ADR-0039 A Full Copy Of A Team And Its Restore]] · [[ADR-0049 The Pre-Release Security Review]]
- Phase: 6, in [[ROADMAP]]
