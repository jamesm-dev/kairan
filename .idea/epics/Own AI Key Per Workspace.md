---
title: Own AI Key Per Workspace
created: 2026-12-15
updated: 2026-12-20
tags: [epic, access]
status: in-progress
theme: People And Agents
phase: 5
sources: [Bring Your Own AI Key]
---

# Own AI Key Per Workspace

## Outcome

An organization can run the mediator on its own AI account, on models that have passed the test.

## Acceptance criteria

- [x] An Admin adds, replaces and removes a key; it is stored encrypted, never shown again, and never logged — verified by key.test.ts (the team owner adds, replaces and removes it, nobody else can; stored sealed, opened only with the same secret for the same team and company; the record names the company, never the key or its last four; a refusal never repeats what was pasted) and accounts.e2e.ts (shown by its company and last four, the page never holds it), e209a14, cb8d915 and ba44ed7, 2026-12-17 (3 pts) ^tsk-78d964
- [ ] Only models that met the bar on the labelled set are offered, each with its score and date (2 pts) ^tsk-bf6306
- [ ] At least one model from a second provider has been scored on the labelled set (3 pts) ^tsk-1aa277
- [ ] A key that fails says so to the Admin, and checks wait rather than switching to the owner's key (2 pts) ^tsk-e91020

## Approach

Encryption as Payday does it: AES-256-GCM from `node:crypto` under a server secret. One interface, one adapter per provider.

> [!note] Brought forward on 2026-12-17
> At the owner's request, the first criterion is built in Phase 1: the team owner sets, replaces and
> removes the team's Claude key on the Account page, Kairan's team owner standing for "an Admin". Nothing
> uses the key until the mediator exists; the other three criteria stay in Phase 5. See
> [[ADR-0021 Password Changes Account Deletion And The Team Key]].
>
> The same day the owner widened it: the key may be from Anthropic, OpenAI, Google, Mistral, xAI or
> DeepSeek, chosen by the owner, and goes only to that company's own address. Each still waits for its
> adapter and a passing score here. See [[ADR-0022 A Team AI Key From Six Companies]].

## Dependencies

- Blocked by: [[Clash Check On Submit]]

> [!warning] Risks
> - No second provider meets the bar: ship with Claude keys only and say so.

## Related

- Theme: [[People And Agents]]
- From: [[Bring Your Own AI Key]]
- Decisions: [[ADR-0021 Password Changes Account Deletion And The Team Key]] · [[ADR-0022 A Team AI Key From Six Companies]] · [[ADR-0040 Check Costs The Monthly Cap And The Team Key]]
- Phase: 5, in [[ROADMAP]]
