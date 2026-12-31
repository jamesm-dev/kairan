---
title: ADR-0016 Choosing Who Sees A New Document
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision, access]
status: accepted
decision: The creator picks the team or several departments, plus people and invites
supersedes:
superseded_by:
---

# ADR-0016 Choosing Who Sees A New Document

## Context

Under [[ADR-0013 Roles Are Sets Of Permissions]], a person who creates a document places it in the
whole team or in one of their own departments, and only the team owner places it anywhere else or
shares it with someone. On 2026-12-15 the owner asked for the new-document page's "Who can see this"
drawer to offer the whole team, certain departments, specific team members, and someone outside the
team, who is invited once the document exists. Kairan sends no email in v1
([[ADR-0003 Password Sign-In And Invite Links]]), so how an outsider is reached had to be chosen too.

## Options

Who may choose what, at creation:

| Option | Pros | Cons |
|---|---|---|
| As today: the whole team or one of the creator's departments | Nothing new to check | The creator cannot do what the drawer is for |
| The creator picks the whole team or several of their departments, plus people | One step from blank page to the right readers | Creators now grant access, once, at creation |
| The creator asks; the team owner approves | The owner stays the only one granting | A document nobody can see until the owner acts |

Reaching someone outside the team:

| Option | Pros | Cons |
|---|---|---|
| A link to copy, tied to the document | No email service; the same invite machinery | The creator must send it themselves |
| Kairan emails it | Nothing to copy | An email service, a sending address, a monthly cost; changes ADR-0003 |
| Not from the drawer: invite from the Team page | Nothing new | Two pages and two steps for one intent |

## Decision

The creator picks more, and outsiders get a link to copy. The owner's choices, 2026-12-15:

1. **At creation the creator chooses who sees the document:** the whole team (if their team role holds
   `doc:edit`), or one or more of their own departments whose role holds `doc:edit`. Several
   departments place the document in each of them.
2. **The creator may also share it with specific team members**, each as viewer or editor (the
   built-in roles), when it is in departments: a share is for a member outside the document's
   departments (ADR-0013, rule 4). A document open to the whole team is already open to all of them.
3. **The team owner may also invite people from outside the team** by typing their email and a role.
   Once the document is created, Kairan shows one invite link per person, to copy and send. Kairan
   sends no email.
4. **After creation nothing changes:** placing the document, sharing it and withdrawing a share stay
   with the team owner (ADR-0013, rule 11).

Filled in by Claude where the owner's choices were silent, to confirm or change:

5. **What a creator can give is capped by what they hold.** Only viewer or editor, never approver or a
   role the team made, and only when every permission in it is one the creator holds on the new
   document. A team can add permissions to a built-in role; a creator still never hands out one they
   do not have.
6. **An outsider's link is personal.** It names the email typed in the drawer and works once, for an
   account with that email; anyone else who opens it is told it is for someone else. A team's
   ordinary invite links stay as they are: one per role, used by many.
7. **An outsider joins the team as a viewer** and gets this document shared with the role chosen for
   it. Like every member, they then read the documents open to the whole team. When the document is
   itself open to the whole team, a share cannot apply, so the role chosen is the team role they join
   with: inviting someone as editor of such a document makes them an editor of every document open to
   the whole team. The drawer says which before the document is created.
8. **The link lasts 7 days and can be withdrawn** from the Team page, like every invite. Each personal
   invite and each share made at creation is an entry in the log, naming the creator.

## Consequences

- Creating a document can grant access to other people. Every grant is one of the existing kinds
  (placement, direct share, invite), so the access function and the route-by-route test need nothing
  new to cover what it decides.
- A personal invite carries a document and a role for it; joining with it writes the membership and
  the share together, in one `record()` call
  ([[ADR-0005 One Event Log With Current-State Tables]]).
- The link is shown once, on the page that created the document: only its hash is stored. Closing the
  page loses it, and the team owner then withdraws it and invites again.
- Sharing a document with every member of the team, one by one, is not the same as the whole team: a
  person who joins later is not included. The drawer offers "Whole team" for that, and lists for
  sharing only members outside the chosen departments.
- A document seen by "just these people" (no department, not the whole team) is still not possible:
  a document in no department is open to the whole team. Revisit if trial teams ask for private
  documents.
- Revisit if creators share too widely, or if owners send links they then cannot find again: an
  emailed invite (the option set aside here) would answer the second.

## Related

- Extends: [[ADR-0013 Roles Are Sets Of Permissions]] (rule 11 keeps the owner's powers after creation)
- Invites: [[ADR-0003 Password Sign-In And Invite Links]]
- Epics: [[Departments And Document Sharing]], [[SOP Editor With Drafts]]
