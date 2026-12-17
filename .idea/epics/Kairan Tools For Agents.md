---
title: Kairan Tools For Agents
created: 2026-12-15
updated: 2026-12-17
tags: [epic, access]
status: planned
theme: People And Agents
phase: 3
sources: [MCP Server For Agents]
---

# Kairan Tools For Agents

## Outcome

An agent can do everything its person can do in the web app, under the same rules.

## Acceptance criteria

- [ ] `read_document` and `get_decision_record` return the official text with open clashes marked, and the reasons for a section (3 pts) ^tsk-933a6d
- [ ] `save_draft` and `submit_update` work privately and submit with a reason (3 pts) ^tsk-ac91e3
- [ ] `get_pending` lists the batches, clashes and questions waiting for the person (2 pts) ^tsk-6dd243
- [ ] `respond` needs the person's own words as evidence they decided, and records them (3 pts) ^tsk-7162f8
- [ ] The web app and the tools call the same functions, proven by one scenario run through both with the same resulting events (3 pts) ^tsk-6445e2

## Approach

Tools are thin wrappers over the service functions the web routes use. `request_reopen` and `confirm_section` join in Phase 4 with the features they need.

No tool reaches the mediator: a submit leaves its check in the database, and `get_pending` shows the findings. See [[ADR-0023 Where The Mediator Runs And How It Is Reached]].
Since 2026-12-17 people are also told live when something involves them, and their assistant fetches
the details through these tools: [[Live Notices]], [[ADR-0024 Live Notices To People And Their Assistants]].

## Dependencies

- Blocked by: [[Agent Access]]
- Blocked by: [[Settling A Clash]]

> [!warning] Risks
> - An agent answering unprompted: the tool description forbids it, the evidence field shows it, and the person sees each answer.

## Related

- Theme: [[People And Agents]]
- From: [[MCP Server For Agents]]
- Phase: 3, in [[ROADMAP]]
- Builds on it: [[Live Notices]], [[Notices In The Assistant]]
