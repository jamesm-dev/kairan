---
title: ADR-0007 Deadlines Close On Schedule And On Read
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: A scheduled job, plus a check when a document opens
supersedes:
superseded_by:
---

# ADR-0007 Deadlines Close On Schedule And On Read

## Context

Rounds must go out and close on time with nobody on the site. Netlify's scheduled functions run only on
published deploys and for at most 30 seconds, and a run could be missed.

## Options

| Option | Pros | Cons |
|---|---|---|
| A scheduled job only | One path | A missed run shows people an open round that is past its deadline |
| Only when someone opens the document | No job | Agents and notices would lag until somebody looks |
| Both, through one function | Always right for the reader, and on time for everyone else | The function must be safe to run twice at once |

## Decision

One function, "advance everything due by this time", called by a job every 15 minutes and whenever a
document is read. It locks the round's row and checks the status again before closing it.

## Consequences

- A deadline takes effect within 15 minutes for notices, and exactly for anyone reading. Entries
  record the deadline itself and when the closing ran.
- The job runs about 2,900 times a month. At one second and 1 GB each that is about 0.8 GB-hours, or
  8 of the 300 free credits. An estimate, to be measured in Phase 0.
- Time is passed in as a value everywhere, so tests control the clock.

## Related

- Epics: [[Walking Skeleton]], [[Approval Rounds]], [[Freshness And Draft Warnings]]
