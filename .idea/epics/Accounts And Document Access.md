---
title: Accounts And Document Access
created: 2026-12-15
updated: 2026-12-15
tags: [epic, access]
status: planned
theme: People And Agents
phase: 1
sources: [Accounts And Invite Links, Roles Per Document]
---

# Accounts And Document Access

## Outcome

People sign up, belong to an organization, and reach only the documents they were added to, in the role they were given.

## Acceptance criteria

- [ ] A person signs up with an email and a password, signs out and signs back in, and gets one-time recovery codes (5 pts) ^tsk-186c54
- [ ] Signing up creates an organization with that person as its Admin, or joins one through an invite link (3 pts) ^tsk-3c608f
- [ ] A creator copies an invite link for a role; it expires, can be withdrawn, and works once per person (3 pts) ^tsk-5fb492
- [ ] Contributors can draft and answer, viewers can only read, and outsiders see nothing, proven by a test per role and action (5 pts) ^tsk-d158db
- [ ] Repeated wrong passwords are slowed down, counted in the database (2 pts) ^tsk-77818b
- [ ] Every access change is an event: who was added or removed, and by whom (1 pt) ^tsk-c28f1a

## Approach

Passwords hashed with scrypt from `node:crypto`; server sessions in the database. One function decides "may this person do this to this document", and every route and tool calls it.

## Dependencies

- Blocked by: [[Walking Skeleton]]

> [!warning] Risks
> - A route that forgets the access check: the role test enumerates routes rather than listing them by hand.

## Related

- Theme: [[People And Agents]]
- From: [[Accounts And Invite Links]] · [[Roles Per Document]]
- Phase: 1, in [[ROADMAP]]
