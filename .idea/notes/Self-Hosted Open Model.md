---
title: Self-Hosted Open Model
created: 2026-12-17
updated: 2026-12-17
tags: [idea, cost]
status: seed
theme: Paying For Checks
horizon: someday
impact: 2
effort: 5
confidence: 2
epic:
---

# Self-Hosted Open Model

The owner's idea, 2026-12-17.

## Pitch

Run an open model, such as Nous Research's Hermes 4, inside Kairan's own private cloud network (a VPC) and
use it as the mediator instead of a paid API.

## Why it might work

- The team's text never leaves Kairan's own cloud: a real selling point for strict teams, such as law
  or health.
- No price per check. Hermes 4 is open-weight, in 14B, 70B and 405B sizes, built on Llama 3.1.

## Why it might not

- At Kairan's size it costs more, not less. Prices found 2026-12-17: an H100 GPU is about $2 to $4 an
  hour (about $1,500 to $3,000 a month, always on), and a 70B model needs one or two. An L4 for a 14B
  model is about $0.33 to $0.80 an hour ($250 to $600 a month), and a 14B model is unlikely to meet the
  bar.
- Against that: at 3,000 tokens in and 1,500 out per check ([[ADR-0002 Claude As The V1 Mediator]]),
  Haiku 5.5 costs about $0.001 a check, Opus 5.5 about $0.042. 1,000 members at two changes a week
  each is about 8,700 checks a month: about $9 on Haiku or $365 on Opus, half that through the batch
  service.
- One GPU works through a burst of 1,000 checks one after another, so the last waits longest. A fast
  burst needs several GPUs.
- Upkeep: patching, uptime, scaling, and a new cloud account
  ([[ADR-0001 Same Hosting As Payday]]). [[ADR-0002 Claude As The V1 Mediator]] and
  [[ADR-0022 A Team AI Key From Six Companies]] (text only to six companies' own addresses; a custom
  address was turned down) would need a new decision.

> [!warning] Riskiest assumption
> An open model meets the bar: 95% of contradictions caught and 90% of flags right.

## What would raise confidence

- [ ] Score Hermes 4 70B on the labelled set through a pay-per-use host before renting any GPU.
- [ ] Revisit when volume passes the break-even: a $2,500-a-month GPU pays only past about 60,000
      Opus-priced checks a month, or a $400 L4 past about 380,000 Haiku-priced ones.
- [ ] Revisit if a customer requires that their text stays in a cloud Kairan controls.

## Related

- Theme: [[Paying For Checks]]
- Tension with: [[ADR-0022 A Team AI Key From Six Companies]]
- Not adopted for now: [[ADR-0023 Where The Mediator Runs And How It Is Reached]], which says when to revisit
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
