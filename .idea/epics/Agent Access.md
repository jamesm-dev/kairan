---
title: Agent Access
created: 2026-12-15
updated: 2026-12-19
tags: [epic, access]
status: done
theme: People And Agents
phase: 3
sources: [MCP Server For Agents]
---

# Agent Access

## Outcome

A person connects an AI agent to Kairan with a key that only ever acts as them, and can switch it off.

## Acceptance criteria

- [x] A decision is recorded on whether the Claude app connects with a personal access token or needs OAuth, after a 1-day spike — verified by ADR-0033 (a personal token, after the spike; OAuth is its own later epic; proposed until one check with the Claude app on the published site), 89d3690, 2026-12-19 (2 pts) ^tsk-d545e7
- [x] A person creates, names and withdraws agent tokens; only a fingerprint of each is stored and it is shown once — verified by tokens.test.ts (only a fingerprint kept, the key shown once), agent-tokens.e2e.ts (made once, works at /mcp without a cookie, stops when withdrawn; without JavaScript; a name must be fit) and delete.test.ts (an account deleted withdraws its keys), a97b20a and 8d35a43, 2026-12-19 (3 pts) ^tsk-8e969d
- [x] A token can do nothing its person cannot, proven by running the role tests through the agent endpoint — verified by roles.test.ts (every action of Phase 1 through the agent endpoint, each refused where the person is refused) and routes.test.ts (nothing under mcp/ reaches around the access check), a97b20a, 2026-12-19 (3 pts) ^tsk-9d2a4c
- [x] Everything done through a token is recorded as the person, marked "via agent" with the token's name — verified by acting.test.ts, tools.test.ts and history.test.ts (recorded as the person, marked with the key's name, a gated change's mark kept once another agrees, the words shown only to the person) and delete.test.ts, baa9e8a, a97b20a, 573ff28 and b433f51, 2026-12-19 (2 pts) ^tsk-6a5c61
- [x] Requests per token are limited, counted in the database — verified by handler.test.ts (judged by the database on every request, and how often), tokens.test.ts and agent-tokens.e2e.ts, a97b20a, 2026-12-19 (2 pts) ^tsk-2e1f7e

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
- Decisions: [[ADR-0009 Personal Access Tokens For Agents]] · [[ADR-0033 The Claude App Connects With A Personal Token]] · [[ADR-0034 Assistants Work Through Personal Keys]]
