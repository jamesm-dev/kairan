---
title: Audit Log And Security Events
created: 2026-12-24
updated: 2026-12-24
tags: [epic, security]
status: planned
theme: Growing Past V1
phase: 6
sources: [Security Event Log, Compliance Exports And Erasure]
---

# Audit Log And Security Events

## Outcome

A team owner can answer "who signed in, from where, and who changed access" for the past year, hand an
auditor a signed file of it, and have a leaver's name taken out of the record on request.

## Acceptance criteria

- [ ] Every sign-in and failed try, password change, recovery code used, provider connected or disconnected, assistant key made or withdrawn, reset link made or used, role or membership change, takeover and site-admin grant writes a security event with who, when, what and a hashed client address, and never a password, code, key or token (5 pts) ^tsk-04fdf1
- [ ] Security events are append-only like the record: the app's own database role can add them and never change or remove them (2 pts) ^tsk-0bbaff
- [ ] A team owner reads the team's security events newest first, filtered by person and kind, in pages, and each person sees their own on Account (3 pts) ^tsk-0c041b
- [ ] A team owner exports the team's record and security events for a date range as CSV and JSON, signed like the full copy, and the export is itself a security event (3 pts) ^tsk-13d0a6
- [ ] Security events are kept for a year, then removed by the scheduled job under a login that is not the app's, and the privacy page says how long they are kept (2 pts) ^tsk-1755de
- [ ] On request, a person who left is shown as "Former member #N" across the record, the events and every export, and the privacy page says what free text this cannot reach (5 pts) ^tsk-262282

## Approach

Security events get a table of their own beside `event`, with the same rule: written in the same
transaction as the change they describe, and granted to `kairan_app` for select and insert only
([[ADR-0050 The App Runs As A Role That Owns Nothing]]). The client address is kept as a keyed hash, never
as it came. The export reuses the full copy's signing ([[ADR-0039 A Full Copy Of A Team And Its Restore]]).
Erasure changes the person's name on their account, which every page reads, and never the entries.

## Dependencies

- Blocked by: [[Safe To Rely On]] (the full copy, its signing and the app's own role)

> [!warning] Risks
> - Removing old events needs a login that can delete, which the app's own role must not have. Early sign:
>   the retention job is written to run inside the app.
> - A year of events per team outgrows the free database plan. Early sign: a demo team's month, measured
>   first, is over 10 MB.

## Related

- Theme: [[Growing Past V1]]
- From: [[Security Event Log]] · [[Compliance Exports And Erasure]]
- Decisions: [[ADR-0049 The Pre-Release Security Review]] · [[ADR-0050 The App Runs As A Role That Owns Nothing]]
- Phase: 6, in [[ROADMAP]]
