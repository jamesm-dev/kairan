---
title: ADR-0031 How The Clash Checker Is Picked
created: 2026-12-19
updated: 2026-12-20
tags: [adr, decision, mediator, cost]
status: accepted
decision: One function picks the clash checker from MEDIATOR, where Kairan runs and the keys it has; on a laptop it is a free practice checker unless MEDIATOR=claude, a team's own key waits until a model passes the clash test, practice findings are marked practice everywhere, and the laptop runs the worker inside the dev server
supersedes:
superseded_by:
---

# ADR-0031 How The Clash Checker Is Picked

## Context

[[ADR-0002 Claude As The V1 Mediator]] makes Claude on the owner's key the clash checker, and
[[ADR-0023 Where The Mediator Runs And How It Is Reached]] runs it as a background worker on the
published site. On 2026-12-18 the owner asked for the whole project to be built "in a way that I can still
test them locally", and earlier that nothing should cost money without asking. Every test submit on a
laptop would otherwise be a paid call, and the Phase 2 exit criteria also need Kairan to work with the
checker off. [[Free Number And Day Check]] proposed a plain program that finds the spec's own demo
("day 1" against "day 3") for free.

## Options

| Option | Pros | Cons |
|---|---|---|
| Claude on a laptop whenever a key is present | Real results everywhere | Every test submit spends the owner's money; tests need the network |
| A recorded fake that replays saved answers | Free | Only knows the documents it recorded; nothing new can be tried |
| A free practice checker: plain rules on numbers, days, times and opposite words | Free, offline, same answer every time; finds the demo's clash | Misses clashes of meaning; must never be mistaken for the real one |
| The checker off on a laptop | Simplest | Phase 2 cannot be tried locally |

The practice checker was taken on 2026-12-18, the owner's choice among these when the build started.

## Decision

1. **One pure function picks the checker** (`mediator/choose.ts`), from `MEDIATOR`, whether Kairan is
   the published site, and the keys it has:
   - `MEDIATOR=off` → off. `MEDIATOR=practice` → the practice checker.
   - Unset on a laptop → the practice checker, always. An `ANTHROPIC_API_KEY` in `app/.env` never turns
     paid checks on by itself.
   - `MEDIATOR=claude`, or unset on the published site → Claude with Kairan's own `ANTHROPIC_API_KEY`.
     With none: the practice checker on a laptop, off when published.
   - A team's saved Anthropic key comes first only once a model has passed the clash test, as
     [[ADR-0022 A Team AI Key From Six Companies]] rule 5 and the Account page promise. The decision that
     closes [[Clash Judgement Spike]] says so; until then `TEAM_KEYS_ALLOWED` stays false and no team's
     key is used.
   - A key from a company with no adapter that passed scoring
     ([[ADR-0022 A Team AI Key From Six Companies]]) is ignored.
   - The model is `claude-opus-5-5` at effort `medium`, set in that one place.
2. **The practice checker is a plain program.** Two steps about the same subject, sharing their content
   words, clash when they give a different number, day or time, or say always against never, or must
   against must not. "48 hours" against "2 days" is not a clash. It labels each change addition, wording
   or contradiction like the real checker, and its quotes pass the same check
   ([[ADR-0008 The Mediator Runs After Submit And Only Advises]]). It needs no network and costs nothing.
3. **Practice findings say so everywhere**: on the pages, in the record, in History and to assistants. A
   change it checked reads "Checked by the practice checker", never "Checked for clashes", and its
   messages are signed "Kairan practice checker".
4. **Suggestions have the same two forms.** The practice suggester tidies spacing, capitals and end
   punctuation and keeps a step's Markdown; Claude's has its own instructions. Either only offers: a
   person takes, edits or ignores every suggestion.
5. **On a laptop the worker runs inside the dev server.** A submit starts it once its transaction has
   committed, and a short timer retries what is due. Unit tests never start it. On the published site it
   is the `check-background` function (ADR-0023 rule 2).
6. **The evals go through the same code.** `pnpm eval:mediator --mediator practice` is free and offline.
   `--model` and `--effort` are refused without `--mediator claude`, which costs money and needs the
   owner's yes each time.

## Consequences

- Phase 2 can be tried end to end with `pnpm dev` for nothing, the day 1 against day 3 demo included.
- The practice checker is no measure of the real one: it misses meaning ("before they start" against
  "day 1"). Phase 0's scores still need the paid run.
- Two checkers to keep honest. Both write through the same quote check and the same tests, and a test
  pins Claude's instructions so the practice work cannot change them.
- Teams' own keys wait for Phase 0's scores, so until then every Claude check on the published site is
  on Kairan's key.
- A published site with no key has the checker off, and every Phase 1 path works unchanged.
- Revisit when practice false alarms become a nuisance on real documents, or when a model that runs on a
  laptop for free passes the labelled set.

## Related

- Refines: [[ADR-0023 Where The Mediator Runs And How It Is Reached]] ·
  [[ADR-0002 Claude As The V1 Mediator]] · [[ADR-0008 The Mediator Runs After Submit And Only Advises]]
- Idea: [[Free Number And Day Check]]
- Epics: [[Clash Check On Submit]] · [[Wording And Combined Versions]]
- Rule 1 amended by: [[ADR-0040 Check Costs The Monthly Cap And The Team Key]] (a recorded passing score in
  `app/evals/mediator/scores.json`, not the `TEAM_KEYS_ALLOWED` switch, lets a team's key be used)
