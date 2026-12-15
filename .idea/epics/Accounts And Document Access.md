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

People sign up, belong to a team, and reach only the documents their roles allow, with exactly the permissions those roles give.

## Acceptance criteria

- [ ] A person signs up with an email and a password, signs out and signs back in, and gets one-time recovery codes (5 pts) ^tsk-186c54
- [ ] Signing up creates a team with that person as its owner and an approver, or joins one through an invite link (3 pts) ^tsk-3c608f
- [ ] Permissions live in a table (`doc:read`, `doc:edit`, `doc:approve`, `doc:delete` for now) and roles are a team's named sets of them; every team has viewer, editor and approver built in (3 pts) ^tsk-acf27e
- [ ] The team owner makes roles by ticking permissions, changes them, and deletes them once unused; the three built-in roles cannot be deleted and their permissions only grow, with a warning before each addition (3 pts) ^tsk-a57fb4
- [ ] The team owner copies an invite link for a role; it expires, can be withdrawn, and works once per person (3 pts) ^tsk-5fb492
- [ ] Each document permission is proven by a test per action: with it the action works, without it the action is refused, and outsiders see nothing (5 pts) ^tsk-d158db
- [ ] Someone holding `doc:delete` archives a document: it leaves every list, keeps its record, and can be brought back (2 pts) ^tsk-20eb87
- [ ] Repeated wrong passwords are slowed down, counted in the database (2 pts) ^tsk-77818b
- [ ] Every access change is an event: who was added or removed, and by whom (1 pt) ^tsk-c28f1a
- [ ] The team owner sees everyone on the team on a Team page, with their role, and gives each of them any of the team's roles (3 pts) ^tsk-0610ac
- [ ] The team owner removes a member: their access and sessions end on their next request, and their past entries keep their label (3 pts) ^tsk-f90d18

## Approach

Passwords hashed with scrypt from `node:crypto`; server sessions in the database. One function answers "does this person hold this permission on this document", and every route and tool calls it.

Access follows [[ADR-0013 Roles Are Sets Of Permissions]] (2026-12-15), which replaced ADR-0012 the same day: permissions in a table, roles as a team's named sets of them, three built-in roles that only grow, and the team owner managing the team until `team:` permissions exist. "Editor" and "approver" replace this epic's "contributor": only `doc:approve` counts in a round. Departments and direct shares build on this in [[Departments And Document Sharing]].

## Dependencies

- Blocked by: [[Walking Skeleton]]

> [!warning] Risks
> - A route that forgets the access check: the role test enumerates routes rather than listing them by hand.

## Related

- Theme: [[People And Agents]]
- From: [[Accounts And Invite Links]] · [[Roles Per Document]]
- Decision: [[ADR-0013 Roles Are Sets Of Permissions]] (replaced [[ADR-0012 Team Department And Document Access]]) · Next: [[Departments And Document Sharing]]
- Phase: 1, in [[ROADMAP]]
