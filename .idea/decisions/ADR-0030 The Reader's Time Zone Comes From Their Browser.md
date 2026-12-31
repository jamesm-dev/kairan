---
title: ADR-0030 The Reader's Time Zone Comes From Their Browser
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, time]
status: accepted
decision: The browser saves its own time zone in a cookie, and the server writes every deadline and moment in that zone, so the first paint, the page after scripts and the page without scripts all agree; with no cookie, times are in UTC and say so
supersedes:
superseded_by:
---

# ADR-0030 The Reader's Time Zone Comes From Their Browser

## Context

[[ADR-0006 How People Agree On A Document]] rule 10 stores deadlines in UTC and shows them "in each
reader's own time zone". The page was written in UTC by the server and corrected by the browser once its
scripts ran, so a page without scripts showed UTC, the first paint flashed the wrong time, and no test
checked the zone (TSK-FE30AE, TSK-463F8B). [[ROADMAP]] Phase 1 names time-zone bugs as a risk.

## Options

| Option | Pros | Cons |
|---|---|---|
| A cookie the browser sets with its own zone | Right on the first paint and without scripts after one visit; no setting to keep | The very first visit without scripts is in UTC |
| A time-zone setting on the account | Works without scripts from the start | One more setting; wrong when someone travels; still needs a default |
| Guess from the language or the address | Nothing to set | Often wrong, and a language says nothing about a zone |

The cookie was taken on 2026-12-18 with the owner's go-ahead to build the whole project.

## Decision

1. **The browser saves its IANA zone** (`Asia/Tokyo`) in the `kairan_zone` cookie on every visit, and
   asks for the page's data again once if it was missing or different.
2. **The server writes every moment in that zone** (`#lib/time-zone.ts`), with its short name
   (`GMT+9`), so the page reads the same before scripts, after them, and without them.
3. **Anything missing, malformed or unknown is UTC**, and the page says "UTC". A zone is accepted only
   if the server's own clock library knows it.
4. **Deadlines are still stored in UTC** (ADR-0006 rule 10); only how they are written changes.

## Consequences

- A browser test runs the pages in Tokyo and Los Angeles, with and without scripts.
- Someone who has never visited with scripts sees UTC, labelled, until they do.
- The cookie holds no personal data beyond a zone name, and is not sent anywhere else.

## Related

- Refines: [[ADR-0006 How People Agree On A Document]] (rule 10: how a reader's zone is known)
- Epics: [[Approval Rounds]] · [[Document Activity Panel]]
