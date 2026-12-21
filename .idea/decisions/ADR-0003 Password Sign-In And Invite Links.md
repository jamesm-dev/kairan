---
title: ADR-0003 Password Sign-In And Invite Links
created: 2026-12-15
updated: 2026-12-21
tags: [adr, decision]
status: superseded
decision: Email and password; invite links copied by hand
supersedes:
superseded_by: ADR-0045 Sign-In With Google And GitHub
---

# ADR-0003 Password Sign-In And Invite Links

## Context

The spec does not say how people sign in, and it puts email after v1. Joining a document must not
depend on Kairan sending anything.

## Options

| Option | Pros | Cons |
|---|---|---|
| Email and password, with an invite link copied by hand | No outside service, no cost | No emailed reset for a lost password |
| Google sign-in with an invite link | One click, no passwords | A Google project to set up; leaves out people without a Google account |
| Emailed sign-in links | No passwords | Needs an email service and a domain first |

## Decision

Email and password, with invite links. The owner's choice, 2026-12-15. Passwords are hashed with
scrypt from `node:crypto`; sessions live in the database. Each person gets one-time recovery codes at
sign-up.

## Consequences

- The email address is not checked, so it identifies an account and proves nothing. Access comes from
  the invite, not from the address.
- An invite link is a key: it expires, can be withdrawn, and every join is recorded.
- Someone who loses both password and codes needs a creator's one-time reset link
  ([[Safe To Rely On]]).
- Revisit when [[Email Notifications]] brings an email service.

## Related

- Superseded by: [[ADR-0045 Sign-In With Google And GitHub]] (2026-12-21: Google and GitHub sign-in added by the owner's choice; everything here stays)
- Amended by: [[ADR-0042 The Phase 5 Security Review]] (sign-in's email step shows whether an address has an account, slowed per client; a sign-in under way gets no session once the password has changed)
- Epic: [[Accounts And Document Access]]
