---
title: ADR-0050 The App Runs As A Role That Owns Nothing
created: 2026-12-24
updated: 2026-12-24
tags: [adr, decision, security]
status: accepted
decision: The published app connects with a login in the kairan_app role, which reads and changes the app's tables, may only add to the record, and owns nothing; migrations keep the owner's login
supersedes:
superseded_by:
---

# ADR-0050 The App Runs As A Role That Owns Nothing

## Context

[[ADR-0005 One Event Log With Current-State Tables]] keeps the record append-only with a trigger that refuses any change,
deletion or emptying, whoever asks. The audit of [[ADR-0049 The Pre-Release Security Review]] found that no
migration made a login with fewer rights, so the published app would connect as the tables' owner. A table's owner
can turn its triggers off, so the record held only as long as no code, and nobody holding that login, tried. A
large team's auditor asks whether the record holds against the app itself.

## Options

| Option | Pros | Cons |
|---|---|---|
| Keep one login; trust the trigger and the code | Nothing to set up | The record holds only while nobody holding the login tries |
| A role for the app that owns nothing (the owner's choice: "build it, apply at go-live") | The database refuses the app any change to the record and any change to a table; one migration and one login to make | One more login to keep; every new table needs its rights, which default privileges give |
| Copy each entry to storage nobody can change (a write-once store, or a chain of hashes) | Proof even against the database's owner | A service to run or pay for; planned with the audit log in Phase 6 |

## Decision

Chosen by the owner on 2026-12-24.

1. **Migration 0024 makes the role `kairan_app`, with no login.** It may read, add, change and delete in every
   table of the `kairan` schema, except the record, which it may only read and add to. It owns nothing, so it
   cannot turn a trigger off, change a table, drop one or make one. Default privileges give it the same rights on
   every table and sequence a later migration makes.
2. **The published site connects as a login that is a member of `kairan_app`** (`DATABASE_URL`). Migrations keep
   the owner's login (`DATABASE_MIGRATION_URL`). The login is made by hand, once, when the site goes live, with
   the owner: the steps are in `app/README.md`, "Going live".
3. **On a computer and in tests** the database inside the process has one user, who owns everything; a test runs
   as `kairan_app` to show what it is refused.

## Consequences

- The record is append-only for the app itself, not only for code that keeps to `record()`.
- A statement that needs a table's owner belongs in a migration, never in the app.
- Until the site goes live with its own login, nothing changes on Supabase but the role itself, made by the next
  migration run there, which the owner says yes to first.
- Revisit with the audit log of Phase 6, if a copy of the record outside the database is wanted.

## Related

- Makes [[ADR-0005 One Event Log With Current-State Tables]] hold for the app itself
- From: [[ADR-0049 The Pre-Release Security Review]]
- Epic: [[Safe To Rely On]]
