---
title: Notices In The Assistant
created: 2026-12-17
updated: 2026-12-19
tags: [epic, access]
status: in-progress
theme: People And Agents
phase: 3
sources: [Live Notices Through Agents]
---

# Notices In The Assistant

## Outcome

A person's running assistant tells them about each notice as it arrives, with what they need to act on it, and never answers for them.

## Acceptance criteria

- [ ] A small Kairan helper for Claude Code, run as a channel, holds the person's live channel with their key, reads each new notice with `get_updates` and shows it in the open session as quoted words from another person, never as instructions (5 pts) ^tsk-bae3a1
- [x] The helper reconnects after a drop and catches up from the marker, so each notice arrives once and none is lost — verified by helper.e2e.ts (reconnects after a drop, catches up from the marker, each notice once), 44be698, 7667c5c and 8d35a43, 2026-12-19 (2 pts) ^tsk-3b8447
- [x] MCP clients that support resource subscriptions are told when the person's notices change; others see them on their next `get_updates` or `get_pending` — verified by updates.test.ts (the kairan://notices subscription told on each change) and helper.e2e.ts, 44be698 and 7667c5c, 2026-12-19 (3 pts) ^tsk-3ee1ca
- [x] A notice never answers: the helper and the tool descriptions only tell, and `respond` still needs the person's own words, proven by a test where notices arrive, one of them written to make the assistant answer, and nothing is answered — verified by updates.test.ts and helper.e2e.ts (a notice written to make the assistant answer: told as quoted words, nothing answered), evidence.test.ts and tools.test.ts (respond still needs the person's own words), a97b20a, 44be698, 7667c5c, 8d35a43 and 83cfe8d, 2026-12-19 (2 pts) ^tsk-ad356a
- [x] One page tells a person how to add the helper to Claude Code with their key, and what it can and cannot do — verified by account-notices.e2e.ts (the help page, linked from the keys, says what to do and what the helper can and cannot do), 573ff28 and 916ab15, 2026-12-19 (1 pt) ^tsk-49c36d

## Approach

Claude Code shows pushed events in an open session through channels: a local MCP server it starts, which declares the `claude/channel` capability. Kairan's helper is that server. It joins the person's channel from [[Live Notices]] and, on each signal, calls Kairan's MCP endpoint like any other tool. Other assistants use MCP's own subscriptions where they support them. See [[ADR-0024 Live Notices To People And Their Assistants]].

## Dependencies

- Blocked by: [[Live Notices]]
- Blocked by: [[Agent Access]] · [[Kairan Tools For Agents]]

> [!warning] Risks
> - Claude Code channels are a research preview: they can change, and a session has to be started with them turned on.
> - Few other assistants show pushed events yet. Those people rely on email ([[Email When Nobody Is Listening]]) or asking.

## Related

- Theme: [[People And Agents]]
- From: [[Live Notices Through Agents]]
- Phase: 3, in [[ROADMAP]]
- Decisions: [[ADR-0034 Assistants Work Through Personal Keys]] · [[ADR-0035 Live Notices And Email On A Laptop]]
