---
title: ADR-0040 Check Costs The Monthly Cap And The Team Key
created: 2026-12-20
updated: 2026-12-20
tags: [adr, decision, mediator, access]
status: proposed
decision: The team owner sees each month's checks, tokens and estimated cost; a monthly cap per team, never above the ceilings whoever runs Kairan sets for Kairan's own key, makes new checks wait, visibly, until the month turns or a limit is raised; a team's own key is used only for a model with a recorded passing score, and when it fails checks wait and the team owner sees why, never switching to Kairan's key
supersedes:
superseded_by:
---

# ADR-0040 Check Costs The Monthly Cap And The Team Key

## Context

Two Phase 5 epics are about who pays for the clash checker and how much:

- [[Safe To Rely On]]: "Costs are visible: checks run, tokens used and the estimate for the month, with a cap
  that pauses checks visibly." The exit criterion: "A monthly cost cap pauses checks and says so."
- [[Own AI Key Per Workspace]]: "Only models that met the bar on the labelled set are offered, each with its
  score and date", and "a key that fails says so to the Admin, and checks wait rather than switching to the
  owner's key".

What exists: each check's entry keeps the model, tokens in and out, and who paid
([[ADR-0031 How The Clash Checker Is Picked]]). Nothing adds them up. The team owner can store a key from one
of six companies ([[ADR-0022 A Team AI Key From Six Companies]]), but no team key is used: ADR-0031 waits for a
model to pass the clash test, and no score is recorded yet. A key or credit error already makes a check wait 30
minutes without using a try. The evals price each model and hold the bar.

On 2026-12-20 the owner asked Claude to go on to Phase 5. The rules below fill what the epics leave open. The
owner can overturn any of them.

## Options

What the cap counts:

| Option | Pros | Cons |
|---|---|---|
| An estimate: each check's tokens times a price list in the code, per team, per calendar month in UTC | Known at once, per team, and on a computer too | An estimate, not the AI company's bill |
| The AI company's own bill | Exact | Not split by team, comes late, and does not exist on a computer |

What a reached cap does:

| Option | Pros | Cons |
|---|---|---|
| New checks wait, and each change says why; they run when the month turns or the cap is raised | Nothing is lost; everyone sees why | A clash can go unnoticed until then |
| Checks are skipped for good | Simple | Those changes are never checked |
| Switch to a cheaper model | Checks go on | A model that did not meet the bar judges clashes |

When a team's key fails:

| Option | Pros | Cons |
|---|---|---|
| Checks wait and the team owner sees why | Nobody spends money they did not agree to | Checks stop until the key is fixed |
| Switch to Kairan's own key | Checks go on | Spends the owner's money without asking, which the epic rules out |

## Decision

Decided by Claude while building Phase 5 on 2026-12-20, under the owner's instruction to build the whole app.
The owner can overturn any of it. Revised the same day after a security review.

**What checks cost**

1. **The team owner sees the costs** on a Costs page in the Team pages: this month's and last month's checks,
   tokens in and out, and the estimated cost, split by who pays (Kairan's key or the team's own).
2. **The estimate is tokens times a price list** kept in the app's code and shared with the evals, from each
   company's published price per million tokens. A model missing from the list counts at the highest price on
   it, so an estimate never reads low. Every entry in the waiting line counts: checks, combining two versions and
   passes, with the wording suggestions made alongside them.
3. **The free practice checker counts what Claude would have cost**: it records the tokens a check of the same
   text would use, at about four characters a token, marked as practice with no money spent. Its estimate
   counts toward the limits below, so they can be tried on a computer.

**The monthly limits**

4. **Each team has a monthly cap in dollars**, set by the team owner on the Costs page; a new team starts at
   $20. When this month's estimate reaches it, new entries wait: they are not run and not lost. Each such change
   says "Not checked yet: this team's monthly limit for checks is reached" on its page and in its activity.
5. **Kairan's own key has ceilings that only whoever runs Kairan sets**, because anyone can start a team. Two
   server settings, in whole dollars: `CHECKS_TEAM_CEILING`, the most one team's checks on Kairan's key may cost
   in a month (default $20), and `CHECKS_SITE_CEILING`, the most every team's checks on Kairan's key together may
   cost (default $100). On Kairan's key a team stops at the lower of its cap and the team ceiling: its owner can
   set the cap lower, never past what Kairan pays. When the site ceiling is reached, every team's entries on
   Kairan's key wait, and each change says "Not checked yet: Kairan's monthly limit for checks is reached". Only a
   team's own key can take a team past the team ceiling, up to its own cap.
6. **Waiting entries run when the month turns (UTC) or a limit is raised**, oldest first, at the usual pace. An
   entry already running finishes, so a month can pass a limit by what was running: the limit is read in the same
   transaction that takes an entry, so no more than that. A missing ceiling setting means its default, and one that
   is not a whole number stops the site from starting; neither ever means no limit.
7. **The team owner sees it on their Dashboard**, under "Waiting for you", while a limit is reached, with a link to
   the Costs page. A notice always belongs to a document, so this is shown, not sent: no email comes.
8. **A team's cap counts every entry of the team**, whoever pays: a team's own key is the team's money. Kairan's
   ceilings count only what Kairan's key paid, the practice checker's included.

**The team's own key**

9. **A team key is used only for a model with a recorded passing score.** `app/evals/mediator/scores.json`,
   checked in, lists each model scored on the labelled set with its company, catch rate, correct rate, set size
   and date; only those that met the bar are offered on the Account page, each with its score and date. This
   amends [[ADR-0031 How The Clash Checker Is Picked]] rule 1: the file replaces its `TEAM_KEYS_ALLOWED` switch.
   It is written by the evals' scoring run, which costs money and runs only with the owner's yes, and it changes
   only through a reviewed pull request. Today it lists none, so no team key is used, and the Account page says so.
10. **A failing key makes checks wait and tells the team owner.** When the company refuses the key, says it is
    out of credit, or the key is gone, checks wait as they do today and Kairan never switches to its own key.
    The team owner sees it on their Dashboard and on the Account page, as one of Kairan's own fixed sentences
    (refused, out of credit, gone, or failed another way) with the time, until the key works again or is
    replaced. The company's own message is never shown or stored, because some repeat part of the key
    ([[ADR-0021 Password Changes Account Deletion And The Team Key]] rule 5). As with the limits, it is shown, not sent.

## Consequences

- The owner can see what the checker costs per team before a real team uses it. No team can spend more of the
  owner's money in a month than the team ceiling, and all teams together no more than the site ceiling; only a
  team's own key can go further, and that is the team's money.
- One busy team, or someone who starts many teams, can use up the site ceiling for everyone until the month
  turns or whoever runs Kairan raises it.
- A team over a limit has unchecked changes for a while. Rounds and answers go on as usual: the checker only
  advises ([[ADR-0008 The Mediator Runs After Submit And Only Advises]]).
- Prices change: the list is code, so a price change is a pull request, and an estimate can drift from the bill
  until then.
- A team key does nothing until the owner pays for a scoring run and a model passes. A second company's model
  also needs its adapter, which waits for the same run.
- Revisit when the AI companies' bills can be read per team, when the trial team's first month shows what a
  month costs, or if teams want a warning before a limit is reached.

## Related

- Builds on: [[ADR-0008 The Mediator Runs After Submit And Only Advises]] · [[ADR-0022 A Team AI Key From Six Companies]] · [[ADR-0031 How The Clash Checker Is Picked]]
- Companions: [[ADR-0039 A Full Copy Of A Team And Its Restore]] · [[ADR-0041 Access Reset Links]]
- Epics: [[Safe To Rely On]] · [[Own AI Key Per Workspace]]
