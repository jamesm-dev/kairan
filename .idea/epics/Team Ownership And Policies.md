---
title: Team Ownership And Policies
created: 2026-12-24
updated: 2026-12-24
tags: [epic, teams]
status: planned
theme: Growing Past V1
phase: 6
sources: [Team Lifecycle]
---

# Team Ownership And Policies

## Outcome

A team no longer depends on one person: ownership can move, more than one person can run it, it can be
closed with a final copy, and its owners set its security rules.

## Acceptance criteria

- [ ] A team owner hands ownership to another member, who accepts it; until they do nothing changes, and both are told (3 pts) ^tsk-79bbdb
- [ ] A team can have co-owners, who can do everything its owner can except close the team or remove the last owner (3 pts) ^tsk-7cf1da
- [ ] A team owner closes the team: it stops at once, a final full copy is offered, and its documents and record are removed after 30 days unless the owner reopens it first (5 pts) ^tsk-812803
- [ ] Team policies set how long a sign-in lasts, when an idle one ends, which ways to sign in members may use, and whether members may make assistant keys (3 pts) ^tsk-8801d2
- [ ] Every ownership and policy change is a security event, and the Team page shows every member the policies in force (1 pts) ^tsk-96dddf

## Approach

Ownership and co-ownership are roles in the existing permission sets ([[ADR-0013 Roles Are Sets Of Permissions]]),
changed through `record()`. Closing a team marks it closed in the app; the removal 30 days later runs as a
scheduled task under a login that can delete, never the app's own
([[ADR-0050 The App Runs As A Role That Owns Nothing]]).

## Dependencies

- Blocked by: [[Audit Log And Security Events]] (policy and ownership changes are security events)
- With: [[Two-Step Sign-In Required By Teams]] (requiring a second step is one of the policies)

> [!warning] Risks
> - A closed team removed by mistake cannot be brought back but from its final copy. Early sign: the
>   removal job runs in a test without the 30-day wait.

## Related

- Theme: [[Growing Past V1]]
- From: [[Team Lifecycle]]
- Decisions: [[ADR-0013 Roles Are Sets Of Permissions]] · [[ADR-0049 The Pre-Release Security Review]]
- Phase: 6, in [[ROADMAP]]
