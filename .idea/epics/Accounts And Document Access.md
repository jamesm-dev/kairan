---
title: Accounts And Document Access
created: 2026-12-15
updated: 2026-12-19
tags: [epic, access]
status: done
theme: People And Agents
phase: 1
sources: [Accounts And Invite Links, Roles Per Document]
---

# Accounts And Document Access

## Outcome

People sign up, belong to a team, and reach only the documents their roles allow, with exactly the permissions those roles give.

## Acceptance criteria

- [x] A person signs up with an email and a password, signs out and signs back in, and gets one-time recovery codes — verified by accounts.test.ts, accounts.e2e.ts and session-security.e2e.ts, ecc84f2 and 3834528, 2026-12-16 (5 pts) ^tsk-186c54
- [x] Signing up creates a team with that person as its owner and an approver, or joins one through an invite link — verified by team.test.ts (createTeam, joining) and team.e2e.ts, 90f9937, 2026-12-16 (3 pts) ^tsk-3c608f
- [x] Permissions live in a table (`doc:read`, `doc:edit`, `doc:approve`, `doc:delete` for now) and roles are a team's named sets of them; every team has viewer, editor and approver built in — verified by team.test.ts (the three built-in roles, made roles), 90f9937, 2026-12-16 (3 pts) ^tsk-acf27e
- [x] The team owner makes roles by ticking permissions, changes them, and deletes them once unused; the three built-in roles cannot be deleted and their permissions only grow, with a warning before each addition — verified by team.test.ts (built-in roles only grow, made roles) and team.e2e.ts, 90f9937 and af8d5bb, 2026-12-16 (3 pts) ^tsk-a57fb4
- [x] The team owner copies an invite link for a role; it expires, can be withdrawn, and works once per person — verified by team.test.ts (invites, one use per person) and team.e2e.ts, 90f9937, 2026-12-16 (3 pts) ^tsk-5fb492
- [x] Each document permission is proven by a test per action: with it the action works, without it the action is refused, and outsiders see nothing — verified by access/actions.test.ts (13 actions, each with and without its permission, outsiders answered as for a missing document, every action module classified), access.test.ts and access.e2e.ts, 03632db, 2026-12-19 (5 pts) ^tsk-d158db
- [x] Someone holding `doc:delete` archives a document: it leaves every list, keeps its record, and can be brought back — verified by archive.test.ts and archive.e2e.ts (it leaves every list, keeps its record, comes back; doc:read and doc:delete both needed), 81356d6, 03632db, 2026-12-19 (2 pts) ^tsk-20eb87
- [x] Repeated wrong passwords are slowed down, counted in the database — verified by accounts.test.ts and session-security.e2e.ts, ecc84f2, 2026-12-16 (2 pts) ^tsk-77818b
- [x] Every access change is an event: who was added or removed, and by whom — verified by team.test.ts and manage.test.ts (an event for every change, none for a refusal), b15dff9, 2026-12-16 (1 pt) ^tsk-c28f1a
- [x] The team owner sees everyone on the team on a Team page, with their role, and gives each of them any of the team's roles — verified by team.test.ts (setMemberRole) and team.e2e.ts, 90f9937, 2026-12-16 (3 pts) ^tsk-0610ac
- [x] The team owner removes a member: their access and sessions end on their next request, and their past entries keep their label — verified by team.test.ts (removeMember) and team.e2e.ts, 90f9937, 2026-12-16 (3 pts) ^tsk-f90d18
- [x] A signed-in person changes their password on the Account page by giving the current one and the new one twice; their other browsers are signed out, this one stays signed in, their recovery codes keep working, and wrong tries are slowed as at sign-in — verified by accounts.test.ts (the current password and the new one twice, every other session ended and this one kept, the recovery codes untouched, wrong tries counted with sign-in's) and accounts.e2e.ts (the Account page's sheet; the other browser is sent to sign in), 992b1bc and 20d0e1e, 2026-12-17 (2 pts) ^tsk-e14bc4
- [x] A person deletes their account under Danger zone after typing their password: they are signed out everywhere, their sign-in, recovery codes, drafts and shares are gone, what they wrote stays in documents and the record under their label, and a team owner can do it only once nobody else is in the team — verified by delete.test.ts (the password first, wrong ones counted with sign-in's; every session, recovery code, draft, share and membership gone and the sign-in refused; their step still the official text and History naming them by their label, never their email; a team owner waits until alone) and accounts.e2e.ts (the Danger zone's sheet; signed out, and the email and password open nothing), e209a14, 20d0e1e, 93477a2 and 25dc3d8, 2026-12-17 (3 pts) ^tsk-0055ce

## Approach

Passwords hashed with scrypt from `node:crypto`; server sessions in the database. One function answers "does this person hold this permission on this document", and every route and tool calls it.

Access follows [[ADR-0013 Roles Are Sets Of Permissions]] (2026-12-15), which replaced ADR-0012 the same day: permissions in a table, roles as a team's named sets of them, three built-in roles that only grow, and the team owner managing the team until `team:` permissions exist. "Editor" and "approver" replace this epic's "contributor": only `doc:approve` counts in a round. Departments and direct shares build on this in [[Departments And Document Sharing]].

Changing a password and deleting an account were added on 2026-12-17, at the owner's request: see [[ADR-0021 Password Changes Account Deletion And The Team Key]]. A deleted account is emptied, never removed, so the record stays whole.

Archiving was settled on 2026-12-19 in [[ADR-0029 Archiving A Document]]: it needs `doc:read` and `doc:delete`, closes every way of changing the document, and is refused while a change waits.

## Dependencies

- Blocked by: [[Walking Skeleton]]

> [!warning] Risks
> - A route that forgets the access check: the role test enumerates routes rather than listing them by hand.

## Related

- Theme: [[People And Agents]]
- From: [[Accounts And Invite Links]] · [[Roles Per Document]]
- Decision: [[ADR-0013 Roles Are Sets Of Permissions]] (replaced [[ADR-0012 Team Department And Document Access]]) · [[ADR-0029 Archiving A Document]] · Next: [[Departments And Document Sharing]]
- Phase: 1, in [[ROADMAP]]
