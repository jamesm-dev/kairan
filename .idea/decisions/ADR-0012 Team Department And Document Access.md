---
title: ADR-0012 Team Department And Document Access
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision, access]
status: superseded
decision: Team roles, department roles, direct shares
supersedes:
superseded_by: ADR-0013 Roles Are Sets Of Permissions
---

# ADR-0012 Team Department And Document Access

> [!warning] Superseded on 2026-12-15
> Replaced by [[ADR-0013 Roles Are Sets Of Permissions]], which keeps the three levels (team,
> department, direct share) but builds every role from permissions stored in tables.

## Context

[[SPECS]] set roles per document and put [[Departments And Org-Wide Access]] out of v1, betting that
per-person access is enough for a first team. On 2026-12-15 the owner asked for a Team page where an
admin manages the team: invites, viewer and editor roles, removing people, departments with a role
each, and documents placed in departments. That brings departments into v1 and changes how access is
worked out, so it is recorded here rather than slipped into code.

## Options

| Option | Pros | Cons |
|---|---|---|
| Roles per document only, as the spec had it | One level of role; nothing to combine | Every person added to every document by hand |
| Team role, department role and direct shares | Access granted by group, as teams organise themselves; single documents can still be shared | Three sources of access to combine and explain; changes who counts as involved in a round |
| The team role as a ceiling over departments | Departments can only narrow access | A department cannot let a team viewer edit its own documents |

## Decision

Team role, department role and direct shares. The owner's choices, 2026-12-15:

1. Every member of an organization has a team role, viewer or editor. Admins manage the team:
   members, invites, departments, where documents are placed, and shares.
2. A department has a name, members and **one role**, viewer or editor. Its members have that role on
   every document placed in it. A document can be in several departments (HR as editor, Sales as
   viewer).
3. A document in no department is open to the whole team, each person by their team role. A document
   in one or more departments is seen only by those departments' members, the people it is shared
   with, and admins.
4. A document in a department can also be **shared directly** with a member outside it, as viewer or
   editor, by an admin or by the document's owner (owners arrive with [[Gated Documents And Overrides]];
   until then, admins).

"Editor" is the plan's "contributor": drafts, submits and answers, and counts as involved in a round
([[ADR-0006 Rules The Spec Leaves Open]], rule 1). "Viewer" reads only.

Filled in by Claude where the owner's choices were silent, to confirm or change:

5. Where a person has more than one grant on a document, the strongest applies: editor over viewer.
6. A department that still holds documents cannot be deleted; its documents are moved first. Deleting
   it would otherwise open them to the whole team without anyone choosing that.
7. The person who creates the organization is its admin. Making further admins is left for later.

## Consequences

- One function works out a person's role on a document from all three sources, and every route and
  agent tool calls it ([[Accounts And Document Access]]). The route-by-route access test covers
  department and direct grants too.
- Moving a document into its first department narrows who can see it; taking it out of its last one
  opens it to the whole team. Both are shown before they happen, and recorded.
- Who is involved in a round is fixed when the round goes out, as for joining and leaving
  (ADR-0006, rule 5): moving a document between departments mid-round changes the next round.
- Team-level changes (a member added, a role changed, a department made) are not about one document,
  but [[ADR-0005 One Event Log With Current-State Tables]] keys every event to a document. The first
  task that records one decides between an organization-level entry in the same log and a sibling
  log, and says so in a note on this ADR.
- With one admin, a team whose admin leaves cannot be managed. [[Safe To Rely On]] already plans a
  creator's reset; a second admin may be needed sooner.
- Revisit if trial teams find three sources of access confusing, or never use departments.

## Related

- Epics: [[Accounts And Document Access]], [[Departments And Document Sharing]]
- Ideas: [[Departments And Org-Wide Access]], [[Roles Per Document]]
- Sign-in and invites: [[ADR-0003 Password Sign-In And Invite Links]]
