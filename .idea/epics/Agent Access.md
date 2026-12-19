---
title: Agent Access
created: 2026-12-15
updated: 2026-12-19
tags: [epic, access]
status: planned
theme: People And Agents
phase: 3
sources: [MCP Server For Agents]
---

# Agent Access

## Outcome

A person connects an AI agent to Kairan with a key that only ever acts as them, and can switch it off.

## Acceptance criteria

- [ ] A decision is recorded on whether the Claude app connects with a personal access token or needs OAuth, after a 1-day spike (2 pts) ^tsk-d545e7
- [ ] A person creates, names and withdraws agent tokens; only a fingerprint of each is stored and it is shown once (3 pts) ^tsk-8e969d
- [ ] A token can do nothing its person cannot, proven by running the role tests through the agent endpoint (3 pts) ^tsk-9d2a4c
- [ ] Everything done through a token is recorded as the person, marked "via agent" with the token's name (2 pts) ^tsk-6a5c61
- [ ] Requests per token are limited, counted in the database (2 pts) ^tsk-2e1f7e

## Approach

A single MCP endpoint over HTTP in the SvelteKit app, stateless, using the official MCP TypeScript SDK. See [[ADR-0009 Personal Access Tokens For Agents]], and [[ADR-0033 The Claude App Connects With A Personal Token]] for how the Claude app connects.

## Dependencies

- Blocked by: [[Accounts And Document Access]]

> [!warning] Risks
> - The Claude app needs full OAuth: that becomes its own epic, and Claude Code carries the phase meanwhile.

## Related

- Theme: [[People And Agents]]
- From: [[MCP Server For Agents]]
- Phase: 3, in [[ROADMAP]]
