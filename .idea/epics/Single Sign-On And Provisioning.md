---
title: Single Sign-On And Provisioning
created: 2026-12-24
updated: 2026-12-24
tags: [epic, security]
status: planned
theme: Growing Past V1
phase: 6
sources: [Company Single Sign-On]
---

# Single Sign-On And Provisioning

## Outcome

A company signs its people in through its own identity provider, adds and removes them from there, and a
person it removes loses access to Kairan at once.

## Acceptance criteria

- [ ] A spike chooses SAML 2.0 or OpenID Connect first, by hand or with which library, against which identity providers (Okta, Microsoft Entra ID, Google Workspace), and its answer is an ADR (2 pts) ^tsk-4c80e6
- [ ] A team owner proves the company owns an email domain with a DNS record before single sign-on can be connected for it (3 pts) ^tsk-4cc0c8
- [ ] A team owner connects the company's identity provider; people with an address at that domain then sign in only through it, with their password and Google or GitHub turned off (5 pts) ^tsk-5043cf
- [ ] Through SCIM the identity provider adds, updates and removes members; removing one ends their sessions and withdraws their assistant keys at once (5 pts) ^tsk-757834
- [ ] On a laptop and in tests, a local stand-in plays the identity provider and its SCIM client, so the whole flow runs with neither (2 pts) ^tsk-781f9e

## Approach

Decided by the spike. Whatever it picks, an account keeps its own id and only gains a link to the company's
identity, as Google and GitHub do ([[ADR-0045 Sign-In With Google And GitHub]]), and removal goes through
the step that already ends a membership and withdraws its keys.

## Dependencies

- Blocked by: [[Two-Step Sign-In Required By Teams]] (the sign-in step that single sign-on replaces for a
  domain) · [[Audit Log And Security Events]] (every provisioning call is a security event)

> [!warning] Risks
> - SAML done by hand is a well-known source of sign-in bypasses. Early sign: the spike's answer is "by
>   hand" without a test suite of known attacks.
> - No identity provider can be tried without its own account. Early sign: the spike finds no free
>   developer account for the provider it picks.

## Related

- Theme: [[Growing Past V1]]
- From: [[Company Single Sign-On]]
- Decisions: [[ADR-0045 Sign-In With Google And GitHub]] · [[ADR-0049 The Pre-Release Security Review]]
- Phase: 6, in [[ROADMAP]]
