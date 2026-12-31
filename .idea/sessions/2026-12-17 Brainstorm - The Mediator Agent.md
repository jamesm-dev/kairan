---
title: 2026-12-17 Brainstorm - The Mediator Agent
created: 2026-12-17
updated: 2026-12-17
tags: [session, brainstorm, clashes]
status: active
---

# 2026-12-17 Brainstorm - The Mediator Agent

The owner asked to brainstorm the mediator while a pull request ran its checks. Nothing here changes the
plan yet: these are ideas for `/shape`.

## Intent ledger

- **Real goal:** make the clash checker the reason a team picks Kairan. It finds contradictions people
  miss, raises them without annoying anyone, costs pennies, and never decides for anyone.
- **Success in 6 months:** a trial team on real SOPs sees mostly real flags (few "not a clash"), settles
  most clashes inside Kairan, and the monthly AI bill is too small to think about.
- **Binding constraint:** no model has been scored yet ([[Clash Judgement Spike]] waits for the owner's
  Claude sign-in and about $12), the owner pays for every check, and one person builds it.
- **Explicitly not:** an AI that writes, approves or settles anything; a general chatbot; agents
  (Phase 3).
- **Corrections from the user:** the owner asked whether to host an open model (Hermes) in a private cloud
  to cut cost, and whether JEV with other models could settle disagreements fast with 1,000 members at
  once. Both are captured below, with the numbers.

## Ideas produced

**[[Trusting The Mediator]]**

- [[Ask Before Labelling]] — ask the author one question with both quotes, instead of a verdict.
- [[Remembers What Was Dismissed]] — a pair marked "not a clash" is not raised again unless it changes.
- [[Real Cases Grow The Test Set]] — with consent, real clashes become labelled cases.
- [[Second Opinion Before A Flag]] — the owner's: a second model must agree before a flag shows.

**[[Paying For Checks]]**

- [[One Check Per Round]] — one batched check per document when its round goes out, at half price.
- [[Free Number And Day Check]] — a free program catches "day 1" against "day 3" before any AI.
- [[Escalate Doubtful Checks To A Stronger Model]] — a cheap model first, the strong one on doubt.
- [[Self-Hosted Open Model]] — the owner's: Hermes in Kairan's own cloud. Costs more at this size.

**[[Catching Clashes]]**

- [[First-Day Library Scan]] — read a team's imported documents once and show where they disagree.
- [[Clash Check Across Documents]] — compare a change with the team's other documents too.
- [[Check My Draft On Request]] — a private check the author asks for before submitting.
- [[Team Glossary From Settled Clashes]] — settled meanings become a glossary later checks use.
- [[Mediator With Read-Only Lookups]] — the mediator as an agent that looks things up.

**[[Knowing Why]]**

- [[Ask The Record Why]] — ask why a line says what it says; answered only from its record.

## Decisions

- Where the mediator runs, how it copes with 10,000 members, and how assistants and the app reach it:
  [[ADR-0023 Where The Mediator Runs And How It Is Reached]], recorded at the owner's request the same
  day. It keeps the model at the AI company and leaves [[One Check Per Round]] for later.
- On the ideas, none yet. Recommended to the owner: [[Ask Before Labelling]], [[One Check Per Round]] and
  [[First-Day Library Scan]] as the strongest three, and not to host a model now
  ([[Self-Hosted Open Model]] has the numbers).

## Next steps

- [ ] The owner signs in to Claude or sets `ANTHROPIC_API_KEY` on their own computer and agrees to about $12, so [[Clash Judgement Spike]] can score Opus, Sonnet and Haiku.
- [ ] The owner says what JEV means for the mediator.
- [ ] The owner reacts to the three recommended ideas.
- [ ] Run `/shape` once enough ideas are promising.

Up: [[INDEX]]
