---
title: ADR-0023 Where The Mediator Runs And How It Is Reached
created: 2026-12-17
updated: 2026-12-17
tags: [adr, decision, mediator]
status: accepted
decision: The model stays at its company; Kairan's worker drains a waiting line
supersedes:
superseded_by:
---

# ADR-0023 Where The Mediator Runs And How It Is Reached

## Context

On 2026-12-17, before Phase 2, the owner asked three questions about the mediator:

1. Could Kairan run an open model, such as Hermes, in a private cloud network of its own, to spend
   less? ([[Self-Hosted Open Model]])
2. Where should the mediator live when 10,000 members use Kairan at the same time?
3. How do people's AI assistants, connected over MCP, reach the mediator, and how does the mediator
   change what the app shows?

[[ADR-0008 The Mediator Runs After Submit And Only Advises]] runs the check in a Netlify background
function after submit, "with Netlify's retries and the scheduled job as a second chance". It does not
say where a change waiting for its check is kept, how fast checks run, or how agents reach the
mediator. [[ADR-0010 Background Jobs Answer Only To Kairan]] lets only Kairan's own code start that
function, with `JOB_SECRET`. Today the scheduled job (`app/netlify/functions/tick.ts`, every 15
minutes) starts the background function (`app/netlify/functions/check-background.ts`) once a day, and
the check itself does nothing yet.

What sets the load: reading, answering and settling clashes never call the AI. Only a submitted change
does. So the mediator's load follows the number of changes sent, not the number of people online.

Estimates, at [[ADR-0002 Claude As The V1 Mediator]]'s 3,000 tokens in and 1,500 out per check and
its cached prices, with an assumed two changes per member each week:

| Members | Checks a month | Haiku 5.5 | Opus 5.5 | Opus 5.5 through the batch service |
|---|---|---|---|---|
| 1,000 | about 8,700 | about $9 | about $365 | about $180 |
| 10,000 | about 87,000 | about $90 | about $3,650 | about $1,800 |

Anthropic's batch service (the Message Batches API) costs half. Most batches finish within an hour,
and all within 24 hours, according to the Anthropic SDK reference bundled with Claude Code, read
2026-12-17. GPU prices found on 2026-12-17: an H100 is about $2 to $4 an hour, and an L4 about $0.33 to
$0.80 ([[Self-Hosted Open Model]]).

## Options

Where the model runs:

| Option | Pros | Cons |
|---|---|---|
| At the AI company, through its API: Anthropic on the owner's key, or the team's own company ([[ADR-0022 A Team AI Key From Six Companies]]) | Paid per check; no servers to run; the company's capacity absorbs bursts | Text leaves Kairan's cloud; each account has a limit on requests per minute |
| An open model such as Hermes 4 on rented GPUs in a private network (the owner's idea) | Text stays in a cloud Kairan controls; no price per check | About $250 to $3,000 a month per GPU, always on: more than the API until about 60,000 Opus-priced checks a month; a burst queues behind one GPU; patching and a new cloud account; not scored against the bar |

How a submitted change reaches its check:

| Option | Pros | Cons |
|---|---|---|
| Submit starts the background function for that one change | The least to build | A burst of submits is a burst of AI calls, which can pass the account's limit; the scheduled sweep has to find unchecked changes anyway |
| Submit leaves a "check needed" entry in Postgres, and a worker takes entries at a set pace | Nothing is lost; the pace stays under the limit; retries and "not checked yet" read from one place; no new service | One more table; the pace must be counted in the database, since nothing lives in memory ([[ADR-0001 Same Hosting As Payday]]) |
| A separate queue service | Built for this | Another account and secret for a small volume; already turned down in [[SPECS]] under Background work |

How assistants on MCP reach the mediator, the first option being what the owner's question pictured:

| Option | Pros | Cons |
|---|---|---|
| The assistant calls the mediator directly, through a tool of its own | It could check a draft before sending ([[Check My Draft On Request]]) | A second way in with its own rules; drafts and other documents could reach the mediator, which ADR-0008 forbids; the mediator would have to judge who is asking |
| Assistants and the mediator meet only in Kairan's functions and database | One set of rules for web and agents; the mediator never needs to know who asked; assistants see findings as people do | An assistant learns of a finding when it asks, not the moment it is made |

When a check runs:

| Option | Pros | Cons |
|---|---|---|
| Each change on submit, within 30 seconds, as [[Clash Check On Submit]] promises (TSK-F61FD0) | People see a clash at once; already planned | One call per change, at full price |
| A document once per round, with all its waiting changes, through the batch service ([[One Check Per Round]]) | Half the price; one call sees every waiting change | Findings within 24 hours, not 30 seconds; accuracy with several changes in one call is unscored; owner edits and documents set to "at once" still need their own check |

## Decision

Recorded at the owner's request on 2026-12-17, from Claude's answers to the three questions.

1. **The model stays at the AI company.** Checks go through the company's API: Anthropic on the
   owner's key ([[ADR-0002 Claude As The V1 Mediator]]), or the team's own company once its adapter has
   passed scoring ([[ADR-0022 A Team AI Key From Six Companies]]). Kairan hosts no model.
2. **The mediator is Kairan's own background worker**, the `check-background` function in the same
   Netlify site, using Kairan's code and database. It is not a separate service.
3. **A waiting line in Postgres hands the work over.** Submitting a change leaves a "check needed"
   entry, written by `record()` in the same transaction as the submission
   ([[ADR-0005 One Event Log With Current-State Tables]]), in the `kairan` schema. It then starts the
   worker with `JOB_SECRET`, at the site's own address taken from its settings, never from the request,
   so nobody can make Kairan send the secret elsewhere. The scheduled job also starts the worker whenever
   entries wait, not only once a day, so a lost start delays a check and never drops it.
4. **The worker keeps the pace.** It takes entries oldest first, a few at a time, counting what it has
   started per key in the database, against the owner or the team and never against the key or any part
   of it. The owner's key and each team's own key each have their own limit and so their own pace. Two copies of the worker never take the same entry. A failed check stays in
   the line and is tried again a few times, with a longer wait each time, and the change shows "not
   checked for clashes yet" meanwhile ([[ADR-0008 The Mediator Runs After Submit And Only Advises]]).
   After the last try it stays that way: a document written to make every check fail cannot spend a
   key's money without end. [[Safe To Rely On]]'s monthly cap still bounds the total.
5. **Each change is still checked on its own submit**, aiming at TSK-F61FD0's 30 seconds. One check
   per round through the batch service is not adopted; see the last consequences.
6. **Assistants and the mediator never talk directly.** An assistant acts as its person, with their
   token ([[ADR-0009 Personal Access Tokens For Agents]]), and calls the functions the web pages use:
   `submit_update` is the web's submit. Its only path to the mediator is the "check needed" entry that
   submit leaves. It sees findings by asking: `get_pending` lists clashes, as the Conflicts tab does. No
   MCP tool starts, steers or reads the mediator.
7. **The mediator changes the app only by writing findings**, through `record()` like every other
   change of state, recorded as the mediator and never as a person (ADR-0008). Pages and assistants read them from the database on their
   next load or call. Nothing is pushed to them.

## Consequences

- 10,000 people online is not 10,000 AI calls. Only submitted changes are checked, and a burst larger
  than the account's limit waits its turn instead of failing. The 30 seconds of TSK-F61FD0 hold while
  submits stay under that limit, which depends on the account's usage tier.
- Teams' own keys spread the load and the cost: each team's checks run under its own limit and on its
  own bill.
- At that size the rest of Kairan needs paid plans. The free Supabase plan pauses after a quiet week
  and keeps no backups, which is already the first revisit in [[ADR-0001 Same Hosting As Payday]].
- [[Clash Check On Submit]] builds the waiting line, the start on submit and the paced worker as part
  of TSK-F61FD0 and TSK-FD6E81. Like every job, the worker must be safe to run twice
  ([[ADR-0007 Deadlines Close On Schedule And On Read]]).
- [[Kairan Tools For Agents]] gets no tool that reaches the mediator. `get_pending` shows its findings,
  and TSK-6445E2 still proves web and tools leave the same events.
- Text sent for a check leaves Kairan's cloud for the AI company, as it does today. A team that needs
  its text kept in a cloud Kairan controls cannot be served until this is revisited.
- Revisit hosting a model when an open model passes the labelled set through a pay-per-use host, and
  either volume passes about 60,000 Opus-priced checks a month (a $2,500-a-month GPU) or a customer
  requires that their text stays in a cloud Kairan controls. Sending a team's text to such a host needs a
  new decision first: [[ADR-0022 A Team AI Key From Six Companies]] lets it go only to the six
  companies' own addresses.
- Revisit one check per round when the cost of checks matters more than findings within 30 seconds,
  and cases with several waiting changes score as well in one call. It would change TSK-F61FD0's
  promise, so the owner decides.
- Revisit the pace if checks wait longer than 30 seconds at busy times: raise the account's limit
  before building anything new.

## Related

- Amended by: [[ADR-0024 Live Notices To People And Their Assistants]] (rule 7: a signal now tells people to look)
- Builds on: [[ADR-0008 The Mediator Runs After Submit And Only Advises]] · [[ADR-0010 Background Jobs Answer Only To Kairan]] · [[ADR-0009 Personal Access Tokens For Agents]] · [[ADR-0002 Claude As The V1 Mediator]] · [[ADR-0022 A Team AI Key From Six Companies]] · [[ADR-0001 Same Hosting As Payday]]
- Ideas: [[Self-Hosted Open Model]] · [[One Check Per Round]] · [[Check My Draft On Request]]
- Epics: [[Clash Check On Submit]] · [[Kairan Tools For Agents]] · [[Agent Access]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
