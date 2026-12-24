---
title: ADR-0005 One Event Log With Current-State Tables
created: 2026-12-15
updated: 2026-12-24
tags: [adr, decision]
status: accepted
decision: Append-only events plus state, in one transaction
supersedes:
superseded_by:
---

# ADR-0005 One Event Log With Current-State Tables

## Context

The spec requires everything to be recorded, append-only, with no exceptions for owners and admins.
Reading a document must also stay fast as the log grows.

## Options

| Option | Pros | Cons |
|---|---|---|
| An event log, and state tables written in the same transaction | Fast reads; the log stays complete; ordinary SQL | Two things that could disagree, so a test must prove they do not |
| Only events, with state rebuilt from them | One truth | Every read is a replay or a cache; harder to change |
| Only state, with an audit table filled by triggers | Simple | Triggers see columns, not reasons or who acted through what |

## Decision

One `event` table, written in the same transaction as the state it describes. The only function that
writes state takes the event as an argument. A database trigger refuses update and delete on `event`.

## Consequences

- A test replays random event sequences and compares the result with the state tables.
- An entry points to an actor label, not a name, so erasure replaces the label and leaves the entry.
- The database owner could still drop the trigger. The log is protected from the app and its users,
  not from whoever holds the database password.

## Related

- Epics: [[Walking Skeleton]], [[Decision Record Beside The Document]]
- Made to hold for the app itself by: [[ADR-0050 The App Runs As A Role That Owns Nothing]] (the published app runs as a role that may only add to the record)
