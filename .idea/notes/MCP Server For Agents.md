---
title: MCP Server For Agents
created: 2026-12-15
updated: 2026-12-15
tags: [idea, access]
status: committed
theme: People And Agents
horizon: next
impact: 5
effort: 3
confidence: 4
epic: Agent Access
---

# MCP Server For Agents

## Pitch

A person's AI agent reads, drafts, submits and answers through the same actions as the web app, recorded as that person, marked "via agent".

## Why it might work

- AI tools already write to team documents; this gives them the same rules.
- One person with four agents is a real user in the spec.

## Why it might not

- An agent could answer for its human without being told to.

> [!warning] Riskiest assumption
> Clients accept a personal access token, so no sign-in server is needed yet.

## What would raise confidence

- [ ] Connect Claude Code and the Claude app to a test server.

## Related

- Theme: [[People And Agents]]
- Epic: [[Agent Access]]
- See also: [[Private Drafts And Explicit Submit]], [[Append-Only Event Log]]
- Session: [[2026-12-15 Brainstorm - Kairan From The Spec]]
