---
title: ADR-0008 The Mediator Runs After Submit And Only Advises
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: Background check; it writes findings, never text
supersedes:
superseded_by:
---

# ADR-0008 The Mediator Runs After Submit And Only Advises

## Context

The spec says the mediator runs only on submit and never accepts, rejects or merges. An AI call takes
seconds, can fail, and reads text that anyone on the document wrote.

## Decision

- Submitting saves and returns at once. A Netlify background function then runs the check, with
  Netlify's retries and the scheduled job as a second chance.
- The mediator receives the official text and the submitted changes with their reasons. It never
  receives a draft, an email address or anything from another document.
- It returns structured findings: a label, the changes involved, and the exact words quoted from each
  side. Quotes are checked against the text; a finding that misquotes is thrown away and retried.
- It can write findings, messages and suggestions. No code path lets it write official text, an answer
  or an event in a person's name.
- A failed check is shown as "not checked for clashes yet". It never blocks a round and is never
  hidden.

## Consequences

- A round could close before a check finishes. The finding still opens the clash afterwards, which
  marks the line unresolved.
- Text in a document may try to instruct the mediator. The worst it can cause is a wrong finding,
  which people can mark "not a clash". Hostile cases are part of the labelled set.
- Every check stores its model, token count and duration, for cost and for later comparison.

## Related

- Epics: [[Clash Check On Submit]], [[Settling A Clash]], [[Wording And Combined Versions]]
