---
title: ADR-0010 Background Jobs Answer Only To Kairan
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: A shared secret between the scheduled and background job
supersedes:
superseded_by:
---

# ADR-0010 Background Jobs Answer Only To Kairan

## Context

[[ADR-0008 The Mediator Runs After Submit And Only Advises]] runs the clash check in a Netlify
background function. That function has a public address, and from Phase 2 every call to it spends the
owner's money on the Claude API.

## Options

| Option | Pros | Cons |
|---|---|---|
| A secret that only Kairan's own code sends | Small; nothing to run | One more setting to make on Netlify |
| Leave it open and check for waiting work | No setting | Anyone can keep it running, and any bug there costs money |
| Run the check inside the scheduled job | No public address | 30 seconds at most, and a wait of up to 15 minutes |

## Decision

The caller sends `JOB_SECRET` as a bearer header, compared in constant time. With no secret set, the
function refuses everyone. A refusal is logged and touches nothing.

Until Phase 2 the background job has no work. The scheduled job starts it once a day, so that the
whole path is seen to run on the live site, and each run leaves a row in `job_run`.

## Consequences

- `JOB_SECRET` must be set on Netlify before the first release. Without it `/health` shows the
  background job as never run, and the scheduled job records the failure.
- `/health` shows when each job last finished, to anyone. It shows nothing else.

## Related

- Epics: [[Walking Skeleton]], [[Clash Check On Submit]]
