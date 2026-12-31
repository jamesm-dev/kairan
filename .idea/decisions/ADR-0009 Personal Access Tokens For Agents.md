---
title: ADR-0009 Personal Access Tokens For Agents
created: 2026-12-15
updated: 2026-12-19
tags: [adr, decision]
status: accepted
decision: Tokens first; OAuth only if the Claude app needs it
supersedes:
superseded_by:
---

# ADR-0009 Personal Access Tokens For Agents

## Context

Agents reach Kairan over MCP. The MCP specification (2026-07-28) makes authorization optional, says
HTTP servers SHOULD follow its OAuth 2.1 flow, and sends tokens as `Authorization: Bearer`. Whether the
Claude app accepts a fixed token for a custom connector was not confirmed on 2026-12-15.

## Options

| Option | Pros | Cons |
|---|---|---|
| Personal access tokens | Small to build; easy to name, list and withdraw | Copied by hand; not the flow the specification recommends |
| Full OAuth 2.1 server | Works with every client that follows the specification | A sign-in server to build and secure before the first agent connects |

## Decision

Proposed: personal access tokens, sent as a bearer header. A one-day spike at the start of Phase 3
checks real clients; if the Claude app needs OAuth, that becomes its own epic.

## Consequences

- Only a fingerprint of each token is stored. A token acts as exactly one person.
- Everything done with one is recorded as that person, "via agent".

## Related

- Epics: [[Agent Access]], [[Kairan Tools For Agents]]
- Accepted on 2026-12-19: built in Phase 3 as [[ADR-0034 Assistants Work Through Personal Keys]] describes; the
  Claude app connects the same way ([[ADR-0033 The Claude App Connects With A Personal Token]]).
