---
title: ADR-0013 Roles Are Sets Of Permissions
created: 2026-12-15
updated: 2026-12-19
tags: [adr, decision, access]
status: accepted
decision: Roles are named sets of permissions stored in tables
supersedes: ADR-0012 Team Department And Document Access
superseded_by:
---

# ADR-0013 Roles Are Sets Of Permissions

## Context

[[ADR-0012 Team Department And Document Access]] fixed two roles in code, viewer and editor, given at
three levels: the team, a department, and a direct share. Later the same day (2026-12-15) the owner
asked for access to be built from permissions instead, so that new roles need no new code: permissions
kept in a table, and roles as named sets of them, for example:

| Role | Permissions |
|---|---|
| viewer | `doc:read` |
| editor | `doc:read`, `doc:edit` |
| approver | `doc:read`, `doc:edit`, `doc:approve` |
| admin | `doc:read`, `doc:edit`, `doc:approve`, `doc:delete` |

The owner then settled which of these every team gets: viewer, editor and approver, as fixed roles
that only ever gain permissions. Admin is an example of a role a team can make. More permissions are
expected later, named the same way: `org:read`, `org:edit`, `team:read`, `team:manage`. Only the
four `doc:` permissions are in scope now.

This replaces ADR-0012 whole, so the rules live in one place. Its department and sharing rules carry
over unchanged except where a role becomes a set of permissions.

## Options

| Option | Pros | Cons |
|---|---|---|
| Fixed roles in code, as ADR-0012 had them | Two roles, nothing to configure | A new role is a code change; "approver" could not exist |
| Roles as named sets of permissions, stored in tables | A team makes the roles it needs; new permissions slot in beside the old | Combining grants means adding up sets, not comparing two names; roles can be misconfigured |

## Decision

Roles are named sets of permissions, stored in tables. The owner's choices, 2026-12-15:

1. **Permissions** are a fixed list in a `permission` table, named `<area>:<action>`. For now there are
   four: `doc:read`, `doc:edit`, `doc:approve`, `doc:delete`. A permission is added with a migration
   and the code that checks it, together: a row no code checks would grant nothing.
2. **Roles** belong to a team: a name and a set of permissions.
3. **Every team has three built-in roles:** viewer (`doc:read`), editor (`doc:read`, `doc:edit`) and
   approver (`doc:read`, `doc:edit`, `doc:approve`). They cannot be deleted. Their permissions cannot
   be taken away: a team can add permissions to them, and what it adds cannot be taken away either.
4. A role is given at three levels, as in ADR-0012:
   - **team role**: every member has one. It applies to documents in no department.
   - **department role**: every department has one. Its members get it on every document placed in
     the department. A document can be in several departments.
   - **direct share**: one document, one member outside its departments, with a role.
5. A document in one or more departments is seen only by those departments' members, the people it
   is shared with, and the team owner. A document in no department is open to the whole team, each
   person by their team role.
6. What each `doc:` permission allows:
   - `doc:read`: open the document and its record.
   - `doc:edit`: keep a private draft and submit changes.
   - `doc:approve`: answer in approval rounds and count in them (see below).
   - `doc:delete`: archive the document, or bring it back. It leaves every list but keeps its record,
     because the event log refuses deletes ([[ADR-0005 One Event Log With Current-State Tables]]).
     No built-in role has it: a team gives it by making a role, or by adding it to a built-in one.

Filled in by Claude where the owner's choices were silent, to confirm or change:

7. **Roles a team makes** can be renamed, have permissions added or taken away, and be deleted when
   no one uses them. "In use" means given to a member, a department, a share or an unused invite link.
   Only the built-in three are fixed.
8. **Grants add up.** A person's permissions on a document are everything their team role (on a
   document in no department), their departments and any direct share give together. Replaces
   "the strongest wins".
9. **Who is involved in a round** is everyone holding `doc:approve` on the document when the round
   goes out. This changes rule 1 of [[ADR-0006 Rules The Spec Leaves Open]], which said "everyone with
   edit access". An author who can edit but not approve submits, but is not counted.
10. **Every other `doc:` permission needs `doc:read`.** A role that could edit what it cannot read
    makes no sense, so the Team page keeps `doc:read` ticked whenever another `doc:` permission is.
11. **The team owner manages the team** until `team:` permissions exist. The team owner is the person
    who made the team, and starts as an approver. They invite and remove members, make and change
    roles, run departments, place documents and share them. To do that they can read every document,
    but otherwise they have exactly the permissions their roles give, so they are not pulled into
    every round. The team owner cannot be removed. When `team:manage` arrives, these powers become a
    permission and the owner becomes the first to hold it.
12. Changing a role's permissions changes them for everyone holding it, at their next request, and is
    recorded. Before a permission is added to a built-in role, the Team page says it can never be
    taken back.
13. A department that still holds documents cannot be deleted until they are moved, as in ADR-0012:
    deleting it would open them to the whole team without anyone choosing that.

## Consequences

- One function gives a person's permissions on a document, from the three levels plus the team
  owner's reading, and every route and agent tool asks it for one permission ("may this person
  `doc:edit` this document?"). The route-by-route test walks each permission, present and missing.
- Built-in roles only grow. A permission added to one by mistake stays: the way back is moving people
  to a role the team made. Hence the warning before adding.
- A role's grant is never a ceiling on who can see a document. An "admin" role a team makes gives
  every `doc:` permission, but on a document in a department it applies only to people in the
  department or shared with it. Seeing everything stays with the team owner until a permission such
  as `org:read` exists.
- With the built-in roles, an editor's change is answered by approvers only. A document where nobody
  but the author holds `doc:approve` behaves like a one-person document: the change is official at
  once, after its clash check (ADR-0006, rule 3). This follows the spec's leaning that changes pass by
  default, but a team that hands out only editor roles skips agreement without noticing. The round's
  screen should say who is involved.
- Who is involved is fixed when the round goes out (ADR-0006, rule 5): moving a document between
  departments, or changing a role's permissions, affects the next round.
- Team-level changes (a role edited, a member added) are not about one document, but
  [[ADR-0005 One Event Log With Current-State Tables]] keys every event to a document. The first task
  that records one decides between an organization-level entry in the same log and a sibling log, and
  says so in a note here.

  > [!note] Decided 2026-12-15, at build
  > The same log. An event's document becomes optional and it gains an optional organization; at
  > least one is set. The append-only trigger is unchanged, and existing entries are never rewritten.
  > Keeping one log keeps [[ADR-0005 One Event Log With Current-State Tables]] true: there is one
  > place to read what happened.
- With one team owner, a team whose owner leaves cannot be managed. [[Safe To Rely On]] plans a
  creator's reset; `team:manage` would let a second person hold the powers.
- Phase 4's override ([[Gated Documents And Overrides]]) names "an owner or an Admin". When it is
  built, overriding becomes its own permission rather than a role's name.
- Revisit if trial teams misconfigure roles, regret a permission added to a built-in role, or never
  make a role of their own.

## Related

- Replaces: [[ADR-0012 Team Department And Document Access]]
- Extended by: [[ADR-0016 Choosing Who Sees A New Document]] (a creator chooses departments and shares at creation)
- Rule 11 amended by: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] (the team owner also edits any document directly, through owner edits, recorded)
- Changes rule 1 of: [[ADR-0006 Rules The Spec Leaves Open]]
- Overriding as its own permission, `doc:override`: [[ADR-0037 Document Owners Sign-Off And Overrides]]
- Epics: [[Accounts And Document Access]], [[Departments And Document Sharing]]
- Ideas: [[Roles Per Document]], [[Departments And Org-Wide Access]]
- Sign-in and invites: [[ADR-0003 Password Sign-In And Invite Links]]
