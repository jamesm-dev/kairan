---
title: Departments And Document Sharing
created: 2026-12-15
updated: 2026-12-19
tags: [epic, access]
status: done
theme: People And Agents
phase: 1
sources: [Departments And Org-Wide Access, Roles Per Document]
---

# Departments And Document Sharing

## Outcome

The team owner groups people into departments, gives each department a role, places documents in
departments and shares a single document with someone outside them, and every person sees and does
exactly what their permissions allow: no more, no less.

## Acceptance criteria

- [x] On the Team page the team owner creates, renames and deletes departments, and gives each one any of the team's roles — verified by team.test.ts (departments) and team.e2e.ts, 90f9937, 2026-12-16 (3 pts) ^tsk-632b8f
- [x] The team owner adds members to a department and takes them out; a person can be in several — verified by team.test.ts (several per person) and team.e2e.ts, 90f9937, 2026-12-16 (2 pts) ^tsk-a5ea2f
- [x] The team owner places a document in one or more departments and takes it out, and is told before it happens when that narrows the document to its departments or opens it to the whole team — verified by manage.test.ts (narrowing and opening need a yes) and access.e2e.ts, b15dff9, 2026-12-16 (3 pts) ^tsk-cc6cfa
- [x] The team owner shares a document that is in a department directly with a member outside it, with any of the team's roles, and can withdraw the share — verified by manage.test.ts (shares) and access.e2e.ts (a share and its withdrawal), b15dff9, 2026-12-16 (3 pts) ^tsk-3060f3
- [x] One function gives a person's permissions on a document: their team role's on a document in no department, plus each of their departments', plus any direct share's, added together; a document in a department is hidden from everyone else; the team owner can read every document. Proven by a table of cases — verified by access.test.ts (a table of cases), b15dff9, 2026-12-16 (5 pts) ^tsk-13b280
- [x] The route-by-route access test also walks department and direct grants, with each permission present and missing — verified by routes.test.ts and access.e2e.ts (the same 404 for each account, every dynamic route), b15dff9, 2026-12-16 (2 pts) ^tsk-7d274a
- [x] Every change to departments, their members, document placement and shares is an entry naming who made it — verified by team.test.ts and manage.test.ts (an entry with a label for each change), 90f9937 and b15dff9, 2026-12-16 (2 pts) ^tsk-3fc2e2
- [x] A department that still holds documents cannot be deleted until they are moved, so deleting one never opens a document to the whole team — verified by team.test.ts (a department holding documents cannot be deleted), 90f9937, 2026-12-16 (1 pt) ^tsk-cdc7c8
- [x] The top right of every document shows who can reach it: its departments and the people it is shared with, or "Whole team"; opening it lists each person and what they can do — verified by access.e2e.ts (who reaches a document, seen by each person), b15dff9, 2026-12-16 (3 pts) ^tsk-8a66a7
- [x] On a computer, the demo team has members in each built-in role, HR and Sales departments, and linked Markdown documents placed in one, both, none or shared directly, so the pages can be tried at once; the public example SOP stays outside every team — verified by access.test.ts (the titles each demo account reads) and demo.test.ts, b15dff9, 2026-12-16 (1 pt) ^tsk-f8d735
- [x] Creating a document, the creator picks the whole team or one or more of their own departments, and sees each choice before creating — verified by create.test.ts and editor.e2e.ts (choosing who sees it), b1bbb1c, 2026-12-16 (2 pts) ^tsk-e6f211
- [x] Creating a document in departments, the creator shares it with team members outside them as viewer or editor, and never gives a permission they do not hold — verified by create.test.ts (shares, never a permission the creator lacks), b1bbb1c, 2026-12-16 (2 pts) ^tsk-86b440
- [x] Creating a document, the team owner invites people from outside the team by email; once it exists, a copyable invite link per person is shown, once — verified by create.test.ts and editor.e2e.ts (each link shown once), b1bbb1c, 2026-12-16 (3 pts) ^tsk-93c9d3
- [x] A personal invite link works once, only for an account with its email; joining with it adds the person to the team as a viewer and shares the document with them, in one recorded change — verified by create.test.ts (once, for its email only) and editor.e2e.ts, b1bbb1c and 45067ae, 2026-12-16 (3 pts) ^tsk-aef7ef
- [x] The Team page lists personal invites with their email and document, and withdraws them like any invite — verified by personal-invites.e2e.ts, 81356d6, 2026-12-19 (1 pt) ^tsk-9aa506

## Approach

Built after the team half of [[Accounts And Document Access]], on its teams, roles, permissions and
access function. New tables for departments, department members, placements and direct shares, in one
migration, each holding a role from the team's roles; the access function gains the department and
share sources and stays the only place that decides. The rules are in
[[ADR-0013 Roles Are Sets Of Permissions]], which replaced ADR-0012.

## Dependencies

- Blocked by: [[Accounts And Document Access]]

> [!warning] Risks
> - Three sources of access are hard to explain. Early sign: a trial member asks why they can, or
>   cannot, see a document.
> - It changes who counts as involved in every round. Early sign: a round's count of people differs
>   from what the team expected.
> - A route that reads a document without the access function. Covered by the route-by-route test,
>   which enumerates routes rather than listing them by hand.

## Related

- Theme: [[People And Agents]]
- From: [[Departments And Org-Wide Access]] · [[Roles Per Document]]
- Decision: [[ADR-0013 Roles Are Sets Of Permissions]] (replaced [[ADR-0012 Team Department And Document Access]])
- Decision: [[ADR-0016 Choosing Who Sees A New Document]] (what a creator picks, and invites from the drawer)
- Phase: 1, in [[ROADMAP]]
