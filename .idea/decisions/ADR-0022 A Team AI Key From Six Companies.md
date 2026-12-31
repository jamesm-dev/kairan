---
title: ADR-0022 A Team AI Key From Six Companies
created: 2026-12-17
updated: 2026-12-17
tags: [adr, decision, access, mediator]
status: accepted
decision: A team's own key may come from Anthropic, OpenAI, Google, Mistral, xAI or DeepSeek, and only ever goes to that company's own address
supersedes:
superseded_by:
---

# ADR-0022 A Team AI Key From Six Companies

## Context

[[ADR-0021 Password Changes Account Deletion And The Team Key]] let a team owner save the team's own
Claude key. On 2026-12-17, before that reached `develop`, the owner asked that the key "support any AI
API key". [[Own AI Key Per Workspace]] already means to run the mediator on more than one company's
models, each through an adapter behind one interface ([[ADR-0002 Claude As The V1 Mediator]]), and only
on models that have passed the clash test.

Nothing uses the key yet: the choice here is what a team may save, and where Kairan may later send it.

## Options

| Option | Pros | Cons |
|---|---|---|
| Claude only, as ADR-0021 has it | Nothing more to build or explain | A team on another company's models cannot bring its key |
| Six main companies: Anthropic, OpenAI, Google, Mistral, xAI, DeepSeek | Covers most teams; Kairan sends text only to addresses written in its own code | A company outside the six waits for a change to Kairan |
| The six, plus any OpenAI-compatible service by its web address | Covers almost anything: OpenRouter, Groq, Azure, a team's own server | Kairan's server would call addresses a team owner types: it must be guarded against internal addresses, and documents go wherever the address points |

The owner chose the six main companies.

## Decision

1. **A team's key is from one of six companies**: Anthropic (Claude), OpenAI, Google (Gemini), Mistral,
   xAI (Grok) or DeepSeek. The owner chooses the company, then pastes the key. One key per team, as before.
2. **Kairan will send text only to each company's own address**, written in Kairan's code. There is no box
   for an address, and none is stored.
3. **The company is bound into the locked key** with the team's id: a key marked as another company's does
   not open, so changing the mark in the database cannot send a key to another company. Keys saved before
   this decision were all Anthropic's and open as Anthropic's only.
4. **A pasted key is checked against its company.** Where a company's keys begin the same way for long
   (`sk-ant-`, `sk-`, `AIza`), that is required; for the others only the shape is checked, so that a real
   key is never refused on a guess. A key that plainly belongs to another of the six is refused, naming
   the company to choose. The words never repeat what was pasted.
5. **The page says whose key it is**, as "An OpenAI key ending in 1234", and that Kairan will use it only
   once a model from that company passes its clash test. The record says which company's key was added,
   replaced or removed, still never the key or its last four.
6. The database refuses a company outside the six. Adding one is a change to Kairan: the list in
   `app/src/lib/ai-providers.ts`, the database's check, and the company's adapter when the mediator uses it.

ADR-0021's rules 5 to 7 stand for the key's locking, its owner and what uses it; rule 5's "Claude key"
now reads "AI key, from one of these six companies".

## Consequences

- An owner of a team on OpenAI, Gemini, Mistral, Grok or DeepSeek can save their key now; it waits for
  that company's adapter and a passing score in [[Own AI Key Per Workspace]].
- Teams on any other service wait for a change to Kairan, and the page names the six.
- Migration 0011 adds the company to every saved key; on Supabase it needs the owner's yes, like any
  migration.
- Revisit when a team asks for a company outside the six, or for a service by its own address.

## Related

- Amends: [[ADR-0021 Password Changes Account Deletion And The Team Key]] rule 5 (a Claude key becomes an AI key from six companies)
- Builds on: [[ADR-0002 Claude As The V1 Mediator]] · [[ADR-0005 One Event Log With Current-State Tables]]
- Epics: [[Own AI Key Per Workspace]] · [[Clash Check On Submit]]
