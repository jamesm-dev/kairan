---
title: Access Requests And Solo Accounts
created: 2026-12-21
updated: 2026-12-21
tags: [epic, access]
status: planned
theme: People And Agents
phase: 5
sources: [Invite-Only Teams And Access Requests, Solo Accounts]
---

# Access Requests And Solo Accounts

## Outcome

Only someone invited into a team, or whose request whoever runs Kairan approved, is in a team; anyone else
who signs up has a solo account that reaches only their own documents, with no AI checks and no team
tools.

## Acceptance criteria

- [ ] Anyone can ask for access on a public page with an email, a role and a company or team name; a second request from the same address updates the waiting one, and the page is slowed per client as sign-in is (3 pts) ^tsk-25fb86
- [ ] A site admin is made only by a command run against the database, never by a page or a setting; site admins see the waiting requests on an Access requests page and approve or decline each, and each decision keeps who made it and when (3 pts) ^tsk-50f90e
- [ ] Approving makes a one-time link, open 7 days and kept only as a hash, shown once to copy and emailed when an email service is set; the link finishes signing up, or signs in, that address and starts a new team named from the request, with them as its owner (5 pts) ^tsk-8fa1b2
- [ ] Signing up with no invite and no approved link makes a solo account: no team, no Team page, no AI checks, no assistant keys, no team settings on Account; starting a team without an approved link is gone, proven route by route (5 pts) ^tsk-ff1499
- [ ] A solo account creates, edits, downloads and archives its own documents with only itself on them, no people, roles or departments to choose, and every change goes through `record()` (5 pts) ^tsk-e287c9
- [ ] A solo account invited into a team joins it with the same sign-in; its own documents stay its own, readable by it alone, and appear apart from the team's (3 pts) ^tsk-1ef96c
- [ ] The migration, a solo demo person and a site admin in the seed, and the privacy page and the help say what a solo account is and what happens to its documents when the account is deleted (2 pts) ^tsk-71a656

## Approach

An account with no active membership is a solo account, which the schema already allows; its documents
are documents of no team, told apart from the public example by naming their owner. The sign-up action
stops starting a team, and a team is started only from an approved request's link. Whoever runs Kairan is
a site admin by a command, as a team is put back by a command (ADR-0039), because email addresses are not
checked and a setting naming an address could be claimed by whoever signs up with it first. See
[[ADR-0044 Invite-Only Teams And Solo Accounts]].

## Dependencies

- Builds on: [[Accounts And Document Access]] · [[Safe To Rely On]]
- Email for approvals: [[Email When Nobody Is Listening]]; until a domain is set, the link is sent by hand

> [!warning] Risks
> - Nearly every page assumes a team. Early sign: a route test finds a team tool a solo account can reach.
> - Requests wait too long for an answer. Early sign: requests older than two days on the admin page.

## Related

- Theme: [[People And Agents]]
- From: [[Invite-Only Teams And Access Requests]] · [[Solo Accounts]]
- Decisions: [[ADR-0044 Invite-Only Teams And Solo Accounts]]
- Next to: [[Public Links For Solo Documents]] · [[Sign-In With Google And GitHub]]
- Phase: 5, in [[ROADMAP]]
