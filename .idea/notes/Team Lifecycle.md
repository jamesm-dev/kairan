---
title: Team Lifecycle
created: 2026-12-24
updated: 2026-12-24
tags: [idea, teams, later]
status: committed
theme: Growing Past V1
horizon: next
impact: 4
effort: 3
confidence: 4
epic: Team Ownership And Policies
---

# Team Lifecycle

## Pitch

A team does not depend on one person: its owner can hand it on, more than one person can run it, it can be
closed with a final copy, and its owner sets its security rules, such as how long a sign-in lasts.

## Why it might work

- Today a team has one owner. If they leave the company, nobody can manage its people, its key or its
  costs, and nobody can close it.
- A company's review asks how access ends and how data is deleted; a team that can be closed, with a
  waiting period and a copy, answers both.

## Why it might not

- Deleting a team means removing its record, which [[ADR-0050 The App Runs As A Role That Owns Nothing]]
  makes the app unable to do: the removal has to run under another login, on a schedule.
- More owners means more people who can change everything; each change has to be recorded and shown.

> [!warning] Riskiest assumption
> A 30-day wait before a closed team is removed is long enough to undo a mistake and short enough for a
> company's deletion policy.

## What would raise confidence

- [ ] Read two companies' data deletion policies for the time they allow.

## Related

- Theme: [[Growing Past V1]]
- Extends: [[Accounts And Invite Links]] · [[Roles Per Document]]
- Epic: [[Team Ownership And Policies]]
- Session: [[2026-12-24 Brainstorm - Enterprise Readiness]]
