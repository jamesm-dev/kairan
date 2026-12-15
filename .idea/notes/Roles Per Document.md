---
title: Roles Per Document
created: 2026-12-15
updated: 2026-12-15
tags: [idea, access]
status: committed
theme: People And Agents
horizon: now
impact: 4
effort: 3
confidence: 5
epic: Accounts And Document Access
---

# Roles Per Document

## Pitch

Creator, owner, contributor and viewer are set per document; Admin is set for the whole organization.

## Why it might work

- Viewers read without being asked to approve, so counts stay fair.

## Why it might not

- Two levels of role are harder to explain than one.

> [!warning] Riskiest assumption
> Five roles cover v1 teams without custom rules.

## What would raise confidence

- [ ] Note every time a trial team asks for a role that does not exist.

> [!note] Reshaped on 2026-12-15
> Roles are now a team's named sets of permissions kept in tables, with viewer, editor and approver
> built in, so a team can make the role it is missing instead of asking for one. See
> [[ADR-0013 Roles Are Sets Of Permissions]].

## Related

- Theme: [[People And Agents]]
- Epic: [[Accounts And Document Access]] · [[Departments And Document Sharing]]
- Decision: [[ADR-0013 Roles Are Sets Of Permissions]] (replaced [[ADR-0012 Team Department And Document Access]])
- See also: [[Owner Gating And Overrides]], [[Departments And Org-Wide Access]]
- Session: [[2026-12-15 Brainstorm - Kairan From The Spec]]
