---
title: Public Links For Solo Documents
created: 2026-12-21
updated: 2026-12-21
tags: [epic, access]
status: done
theme: People And Agents
phase: 5
sources: [Public Read-Only Links]
---

# Public Links For Solo Documents

## Outcome

The owner of a solo document can hand anyone a link that shows its official text, read-only, with no
account, and can stop that link at any moment.

## Acceptance criteria

- [x] The owner of a solo document turns on a link that anyone can open without an account and only read; turning it off, or making a new one, stops the old link at once — verified by links/links.test.ts and public-link.e2e.ts, 3af5b58 (3 pts) ^tsk-692f6b
- [x] The link's page shows only the title and the official text, no draft, record, name or email; it asks search engines not to index it, is slowed per client, and a wrong or stopped link is a plain 404 — verified by links/links.test.ts, links/routes.test.ts and public-link.e2e.ts, 3af5b58 and c10b288 (3 pts) ^tsk-c027e4
- [x] A link's token is 256 random bits and only its hash is kept; turning a link on or off is recorded, and a team's document can never be given one — verified by links/links.test.ts and public-link.e2e.ts, 3af5b58 (2 pts) ^tsk-a6ea78

## Approach

The public example page already shows one document to people with no account. A shared link is that page
for the one document its token names, read through the same rendering, with nothing from the record.
See [[ADR-0044 Invite-Only Teams And Solo Accounts]].

## Dependencies

- Blocked by: [[Access Requests And Solo Accounts]]

> [!warning] Risks
> - A leaked link is readable by anyone it reaches: the owner's chosen trade. The page says so where the
>   link is turned on.

## Related

- Theme: [[People And Agents]]
- From: [[Public Read-Only Links]]
- Decisions: [[ADR-0044 Invite-Only Teams And Solo Accounts]]
- Phase: 5, in [[ROADMAP]]
