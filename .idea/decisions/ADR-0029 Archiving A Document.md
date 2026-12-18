---
title: ADR-0029 Archiving A Document
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, access]
status: accepted
decision: Someone holding doc:read and doc:delete archives a document; it leaves every list and cannot be changed, keeps its text and record, still opens at its address, and comes back the same way. It is refused while a change waits
supersedes:
superseded_by:
---

# ADR-0029 Archiving A Document

## Context

[[ADR-0013 Roles Are Sets Of Permissions]] gives `doc:delete` its own permission, and the
[[Accounts And Document Access]] epic asks that someone holding it archive a document: it leaves every
list, keeps its record, and can be brought back (TSK-20EB87). [[ADR-0005 One Event Log With Current-State Tables]]
never deletes an entry, so a document cannot really go away. What archiving means had to be decided.

## Options

| Option | Pros | Cons |
|---|---|---|
| Hide it from lists only | Least to build | Drafts, rounds and owner edits would go on changing a document nobody can find |
| Hide it and close every way of changing it, refusing while a change waits | Nothing changes out of sight; nobody's waiting change is lost | A waiting change must be settled first |
| Hide it and send back every waiting change | Archive at any moment | Archiving would end other people's changes without their say |

The defaults were taken on 2026-12-18 with the owner's go-ahead to build the whole project.

## Decision

1. **Who:** someone holding both `doc:read` and `doc:delete` on the document. The team owner too only
   through a role that holds them. Anyone else gets the same answer as for a missing document.
2. **Archived:** the document leaves every list, Pending, link suggestions and downloads of the team,
   and appears on its own Archived page. It still opens at its address, read-only, for those who could
   read it, with its history.
3. **Nothing changes it:** no owner edit, no draft, no new change, no "edit it again". A draft that
   already existed stays the author's, but cannot be submitted.
4. **Refused while a change waits:** "A change to this document is waiting for approval. Let it be
   agreed to, or sent back, before archiving." A round due at that moment is closed first.
5. **Brought back** the same way, by the same people, and it is as it was.
6. **Each is one entry** (`document.archived`, `document.restored`) with the actor's label and their
   reason if they gave one. The text and the record are untouched: `document.archived_at` (migration
   0012) is the only change.

## Consequences

- Archiving never ends anyone's change; someone who wants to archive at once settles it first.
- Real deletion is still not offered. If a team ever needs it, it is a new decision, as it means erasing
  words from the record.

## Related

- Builds on: [[ADR-0013 Roles Are Sets Of Permissions]] · [[ADR-0005 One Event Log With Current-State Tables]]
- Epics: [[Accounts And Document Access]]
