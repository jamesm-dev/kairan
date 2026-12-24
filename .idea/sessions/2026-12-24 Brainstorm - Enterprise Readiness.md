---
title: 2026-12-24 Brainstorm - Enterprise Readiness
created: 2026-12-24
updated: 2026-12-24
tags: [session, brainstorm, security]
status: done
---

# 2026-12-24 Brainstorm - Enterprise Readiness

A short capture for `/epic`, not a full session. The owner asked for a security check of the whole app with
"governance and security compliance for the big teams or enterprise" first. The check found what to fix
before the release ([[ADR-0049 The Pre-Release Security Review]]) and what large teams need beyond fixes,
which the owner chose to plan as a phase after the release.

## Intent ledger

- **Real goal:** a company's security review can approve Kairan for a large team, without the owner having
  to promise things the app does not do.
- **Success in 6 months:** one company's review has approved Kairan, every sign-in and access change in
  its team can be shown to an auditor, and nobody it removed could still get in.
- **Binding constraint:** the release comes first, and Kairan runs on free plans; single sign-on and
  terms both need outside parties (identity providers, a lawyer) the owner has to bring in.
- **Explicitly not:** a SOC 2 or ISO 27001 audit itself, paid plans ([[Paid Plans]] stays parked), data
  kept in more than one region, or imports ([[Import And Sync]] stays parked).
- **Corrections from the user:** the owner picked, from four options, all four groups of work ("Audit log
  and security events", "MFA, then SSO and SCIM", "Team lifecycle and policies", "Legal, disclosure,
  operations") and "New phase after release (Recommended)".

## Ideas produced

Growing Past V1:
- [[Security Event Log]] — every sign-in and access change written down, read and exported. 5 / 3 / 4.
- [[Two-Step Sign-In]] — a code from an authenticator app, which a team can require. 4 / 3 / 4.
- [[Company Single Sign-On]] — the company's identity provider signs people in and removes them. 5 / 5 / 3.
- [[Team Lifecycle]] — ownership that moves, co-owners, closing a team, and its security rules. 4 / 3 / 4.
- [[Security Policy And Operations]] — reporting a vulnerability, terms, tested backups, replaceable
  secrets. 4 / 2 / 4.
- [[Compliance Exports And Erasure]] — extended, not re-proposed: its export and erasure join the
  security event log.

## Decisions

- Phase 6, after the release, as the owner chose: [[ADR-0049 The Pre-Release Security Review]].
- Five epics, not four. "MFA, then SSO and SCIM" is two outcomes and more than five days, so it is split
  into [[Two-Step Sign-In Required By Teams]] and [[Single Sign-On And Provisioning]]. The others are
  [[Audit Log And Security Events]], [[Team Ownership And Policies]] and
  [[Disclosure Terms And Operations]].
- Points are first estimates; the two spikes (passkeys, and SAML or OpenID Connect) settle the approach
  before the larger tasks are sized again.

## Next steps

- [ ] Release Phase 5 first.
- [ ] Before Phase 6 starts, find one company whose security review Kairan can answer, and ask what it
  requires.

Up: [[INDEX]]
