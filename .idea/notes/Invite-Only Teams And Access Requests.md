---
title: Invite-Only Teams And Access Requests
created: 2026-12-21
updated: 2026-12-21
tags: [idea, access]
status: committed
theme: People And Agents
horizon: now
impact: 4
effort: 3
confidence: 4
epic: Access Requests And Solo Accounts
---

# Invite-Only Teams And Access Requests

## Pitch

A team exists only because someone was let in: a public form asks for an email, a role and a company or
team name, whoever runs Kairan approves it, and the approval's link lets that person finish signing up
with a new team of their own, named from the request, which they own.

The owner's words, 2026-12-21: "it should only be via invte. people can request access which is shows
them a form and asks for their email, role, and company/team name. once approved by me, it will send
them a link where they can complete the signup."

## Why it might work

- It closes the gap [[ADR-0042 The Phase 5 Security Review]] left open: anyone could sign up, and every
  new account got a team with its own cap on Kairan's key, so one person with many addresses could use
  up the site's monthly ceiling.
- Whoever runs Kairan sees who is coming before any AI is paid for, which suits a trial with a few teams.
- The link reuses what invite links already do: a hashed token, a time limit, one use, every use
  recorded ([[Accounts And Invite Links]]).

## Why it might not

- With no domain there is no email, so the approval link has to be sent by hand at first.
- Email addresses are not checked ([[ADR-0003 Password Sign-In And Invite Links]]), so the link, not the
  address, is what proves the request was approved.

> [!warning] Riskiest assumption
> Whoever runs Kairan answers requests quickly enough that people do not give up waiting.

## What would raise confidence

- [ ] The first three requests in the trial are answered within a day.

## Related

- Theme: [[People And Agents]]
- Extends: [[Accounts And Invite Links]]
- Builds on: [[Solo Accounts]] (what everyone else gets)
- Epic: [[Access Requests And Solo Accounts]]
- Session: [[2026-12-21 Brainstorm - Invite-Only Access]]
