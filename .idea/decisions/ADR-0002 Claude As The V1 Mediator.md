---
title: ADR-0002 Claude As The V1 Mediator
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: Claude on the owner's key; other keys in Phase 5
supersedes:
superseded_by:
---

# ADR-0002 Claude As The V1 Mediator

## Context

[[Contradiction Detection]] is the biggest risk in the spec, and the spec wants two plans: AI included,
and bring your own key. Supporting several providers first would multiply the testing of the part that
matters most.

Prices from Anthropic's published list as bundled with Claude Code (cached 2026-11-03), per million
tokens in and out: Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10, Haiku 5.5 $0.10 / $0.50 for prompts up to
100K tokens.

## Options

| Option | Pros | Cons |
|---|---|---|
| The owner's Claude key | One model to prove; a team can try Kairan with no setup | The owner pays for every check |
| Each team's own key | No cost to the owner | Nobody can try it without a key; several providers to prove before v1 |
| Both from the start | Matches the pricing section | The most work before anyone can use it |

## Decision

Claude, on the owner's API key, through the official `@anthropic-ai/sdk` with structured output. The
owner's choice, 2026-12-15. Teams' own keys come in Phase 5 ([[Own AI Key Per Workspace]]).

The starting model is `claude-opus-5-5`. [[Clash Judgement Spike]] scores it against Sonnet 5.5 and
Haiku 5.5 and amends this record with the model that meets the bar.

## Consequences

- Rough cost, an estimate until the spike measures it: at 3,000 tokens in and 1,500 out, a check is
  about 4 cents on Opus 5.5, so 100 submissions a month is about $4.
- The key is a server secret on Netlify. It is never in the repository or in a page.
- The mediator is called through one interface, so another provider is an adapter and not a rewrite.
- [[Safe To Rely On]] adds a monthly cap that pauses checks visibly.

## Related

- Epics: [[Clash Judgement Spike]], [[Clash Check On Submit]], [[Own AI Key Per Workspace]]
