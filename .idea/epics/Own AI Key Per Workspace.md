---
title: Own AI Key Per Workspace
created: 2026-12-15
updated: 2026-12-21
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
- [x] Only models that met the bar on the labelled set are offered, each with its score and date — verified by scores.test.ts (offered only for a held-back run at the app's effort with 3 or more runs, no failed checks, the bar met and the current instructions), record.test.ts (`--record` refuses anything else before a paid call), key-view.test.ts (Account lists each with its score and date) and worker.teamkey.test.ts (a team key runs only an offered model, and none while the list is empty), 5c83fe9 and 711e2bc, 2026-12-20. None is offered yet: no paid scoring run has been made (2 pts) ^tsk-bf6306
- [ ] At least one model from a second provider has been scored on the labelled set (3 pts) ^tsk-1aa277
- [x] A team's OpenAI key runs checks through an OpenAI adapter behind the same interface as Claude's, only on an OpenAI model with a recorded passing score, and the scoring command scores OpenAI models too — verified by mediator/openai.test.ts, checks/worker.openai.test.ts, mediator/choose.test.ts and evals/mediator/openai.test.ts, ec4391f (5 pts) ^tsk-bee698
- [x] A key that fails says so to the Admin, and checks wait rather than switching to the owner's key — verified by worker.teamkey.test.ts (401, 402, a credit-balance 400, 403 and 404 mark the key once with a fixed code and none of the company's words; its checks wait and never use Kairan's key; a key that will not open waits and gives up after 7 days; a key saved since is not blamed), key-failure.test.ts and key-view.test.ts (the team owner sees the reason and since when), 5c83fe9 and 711e2bc, 2026-12-20 (2 pts) ^tsk-e91020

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
>
> On 2026-12-21 the owner chose OpenAI as the second company to connect. Its adapter comes first, tested
> against a local stand-in; scoring OpenAI's models needs an OpenAI key and the owner's yes to the cost.
> See [[ADR-0043 Resend Email And OpenAI As Second AI Company]].

## Dependencies

- Blocked by: [[Clash Check On Submit]]

> [!warning] Risks
> - No second provider meets the bar: ship with Claude keys only and say so.

## Related

- Theme: [[People And Agents]]
- From: [[Bring Your Own AI Key]]
- Decisions: [[ADR-0021 Password Changes Account Deletion And The Team Key]] · [[ADR-0022 A Team AI Key From Six Companies]] · [[ADR-0040 Check Costs The Monthly Cap And The Team Key]] · [[ADR-0043 Resend Email And OpenAI As Second AI Company]]
- Phase: 5, in [[ROADMAP]]
