---
title: SPECS
created: 2026-12-15
updated: 2026-12-25
tags: [specs, project]
status: active
---

# SPECS

> [!abstract] In one sentence
> Kairan is a shared team document where an AI mediator catches contradictions, helps the people
> involved settle them, and records why every line says what it says. People decide; the agent never
> does.

Product source: Kairan product spec v0.1, 2026-12-14, as an
[interactive page](https://claude.ai/artifact/LabxLYxGajoPM419Fh1SPr) and an
[editable document](https://claude.ai/artifact/1nNWZf1XRqxanHtvqS8A89). This note is the build contract
made from it. Where the two disagree, ask. The editable document stayed at v0.1, and since 2026-12-23 the
page no longer links to it: the page is the one place the product spec is kept up to date.

> [!note] The interactive page is v0.2 since 2026-12-17
> It was brought in line with the decisions made since v0.1: departments, roles as sets of permissions,
> Markdown documents and downloads, file imports, a team's own AI key from six companies, and live
> notices with email ([[ADR-0024 Live Notices To People And Their Assistants]]). The editable document is
> still v0.1: it needs a Claude Docs connector to change.

## Identity

| | |
|---|---|
| Name | Kairan (回覧), after the board Japanese neighbours pass from house to house |
| One-liner | One doc. Everyone's input. A record of why. |
| Domain | kairanhq.com, named in the spec; ownership not confirmed |
| Repo / package | `kairan`, a GitHub repository, public since 2026-12-24 under the license below: work goes into `develop` by pull request, released phases into `main` |
| License | FSL-1.1-MIT, the Functional Source License with the MIT license two years on, chosen 2026-12-23: anyone may read and use the code except to compete with Kairan. What came from tateru keeps its MIT license. See [[ADR-0048 Functional Source License]] |

## Users and job

Teams of about 3 to 20 people who keep SOPs, and find that several versions exist and nobody knows why a
step is there. One person running several agents is a supported case, not an afterthought. They hire
Kairan to end up with one agreed document that can explain itself. See [[Agreeing On Changes]] and
[[Knowing Why]].

## Success

A team runs a real SOP through Kairan for 30 days, and members open the decision record to answer "why
does it say this?" The number that counts as working: at least one team completes the month, and at
least half its members open the record at least once.

The second half of that number is a proposal; the spec gives the signal without a threshold.

## Scope — v1

- [[Walking Skeleton]] and [[Clash Judgement Spike]]
- [[Accounts And Document Access]], [[Departments And Document Sharing]], [[SOP Editor With Drafts]],
  [[Downloads And Obsidian Vaults]], [[Approval Rounds]], [[Decision Record Beside The Document]]
- [[Clash Check On Submit]], [[Settling A Clash]], [[Wording And Combined Versions]]
- [[Agent Access]], [[Kairan Tools For Agents]], [[Live Notices]], [[Notices In The Assistant]],
  [[Email When Nobody Is Listening]]
- [[Gated Documents And Overrides]], [[Reopening Approved Lines]], [[Freshness And Draft Warnings]]
- [[Own AI Key Per Workspace]], [[Safe To Rely On]]
- [[Access Requests And Solo Accounts]], [[Public Links For Solo Documents]], [[Sign-In With Google And GitHub]]

The last three joined v1 on 2026-12-21, before the release, at the owner's request: a team only by invite or an
approved request, everyone else a solo account sharing by public link, and Google and GitHub sign-in. See
[[ADR-0044 Invite-Only Teams And Solo Accounts]] and [[ADR-0045 Sign-In With Google And GitHub]].

## After v1 — Phase 6

- [[Audit Log And Security Events]], [[Two-Step Sign-In Required By Teams]], [[Single Sign-On And Provisioning]],
  [[Team Ownership And Policies]], [[Disclosure Terms And Operations]]

Planned on 2026-12-24, after the release, at the owner's request: what a large organization's security review asks
for, beyond the fixes made before the release. See [[ADR-0049 The Pre-Release Security Review]] and
[[2026-12-24 Brainstorm - Enterprise Readiness]].

## Non-goals

| Out of v1 | Why |
|---|---|
| [[Import And Sync]] | A product of its own; one SOP can be pasted in |
| [[Comments On A Change]] | Wanted, as its own epic after this plan; when built, comments reach people live through [[Live Notices]] |
| [[Paid Plans]] | Prices are open, and billing proves nothing about the mediator |
| [[Real-Time Co-Editing]] | Works against private drafts and explicit submit |
| [[Custom Approval Rules]] | One set of rules until real teams show where it fails |
| [[Compliance Exports And Erasure]] | The log is built for it now; the tools come in Phase 6, after the release |
| [[More Document Types]] | SOPs are enough to prove the mediator |

Departments were on this list until 2026-12-15, when the owner brought them into v1:
[[ADR-0012 Team Department And Document Access]], since replaced by
[[ADR-0013 Roles Are Sets Of Permissions]].

[[Email Notifications]] was on this list until 2026-12-17, when the owner asked that everything
involving other team members reach them live through their own assistant, with email for anyone whose
assistant is not running: [[ADR-0024 Live Notices To People And Their Assistants]].

## Stack

Versions were read from npm on 2026-12-15. `/setup` pins what the lockfile resolves.

| Layer | Choice | Why | Alternatives considered |
|---|---|---|---|
| Language / runtime | TypeScript on Node.js 24 | One language for pages, rules, jobs and MCP tools; the types carry the round and clash states. Node 24 is Netlify's default and what is installed here. Costs a build step. | Node 26 — Payday found Netlify's runtime for it was only a preview (2026-11-15); recheck later. Plain JavaScript — no help with states. |
| Framework | SvelteKit 3 with Svelte 5 | Reading must be quick on a phone, so little JavaScript; pages, form actions and the MCP endpoint live in one project. Familiar from Payday, which is a real reason here. Costs a smaller ecosystem than React. | Next.js — larger ecosystem, more JavaScript on the page. Separate front end and API — two deploys for one small team. |
| Package manager | pnpm 12, pinned in `packageManager` | Catches undeclared dependencies; quick in CI. Costs one more tool. | npm — already there, allows undeclared imports. |
| Database | Supabase Postgres, reached only by the server; PGlite in development and tests | Closing a round needs transactions and row locks, and the log needs a trigger that refuses edits. Costs: no backups and a pause after a quiet week on the free plan. See [[ADR-0001 Same Hosting As Payday]]. | SQLite — no disk on Netlify. A document store — no row locks across records. |
| Data access / migrations | Drizzle ORM 0.45 with the `postgres` driver; checked-in SQL migrations run by the deploy | Typed queries close to SQL, and migrations a person can read. Costs two dependencies. Payday had to stay on `postgres` 3.4.9; rechecked at setup, 4.3.0 works with Drizzle 0.45.4 (migrations, seed and both jobs run over a real connection). | Prisma — heavier client. Raw SQL — no typed schema. |
| Auth | Email and password (scrypt, `node:crypto`), database sessions, recovery codes, invite links; Google and GitHub sign-in by the authorization code flow with PKCE, by hand | A team only by invite or approved request; anyone else is a solo account ([[ADR-0044 Invite-Only Teams And Solo Accounts]]). Google and GitHub added by the owner on 2026-12-21, keyed on each provider's stable id and never joined to an account by matching the email ([[ADR-0045 Sign-In With Google And GitHub]], superseding [[ADR-0003 Password Sign-In And Invite Links]]). Costs: two provider apps to set up, and the security work is ours. | A sign-in library — a dependency in the most sensitive path. Emailed links, Supabase Auth — a service or a lock-in. |
| Mediator | Claude through `@anthropic-ai/sdk`, structured output; `claude-opus-5-5` until the spike decides | The biggest risk deserves the strongest default, then evidence. Costs money per check, paid by the owner. See [[ADR-0002 Claude As The V1 Mediator]]. | Several providers at once — multiplies the testing. Text comparison alone — cannot see that "day 1" and "before they start" clash. |
| Background work | Netlify scheduled and background functions | Deadlines close with nobody there; AI checks outlast a page load. Costs being safe to run twice. See [[ADR-0007 Deadlines Close On Schedule And On Read]] and [[ADR-0008 The Mediator Runs After Submit And Only Advises]]. | A queue service — another account for a small volume. |
| Agent interface | MCP over HTTP with `@modelcontextprotocol/sdk` | The spec requires it, with the same actions as the web app. See [[ADR-0009 Personal Access Tokens For Agents]]. | A plain API — every agent would need its own adapter. |
| Live notices | Supabase Realtime: a private channel per person that carries only "something new for you"; the person's assistant or open page then reads the notice from Kairan with their own access. Email through a sending service chosen in Phase 3 | Anything that involves another team member reaches them within about two seconds, and the database is already Supabase. Costs: Supabase's connection caps (200 on Free, 500 on Pro), a per-person pass the Phase 3 spike must prove, and one more service for email. See [[ADR-0024 Live Notices To People And Their Assistants]]. | Asking every few seconds — slow, or costly at scale. An always-on server of our own — Netlify functions stop after 60 s. |
| Styling / UI | Tailwind CSS 4, themed with the design tokens from the spec page only: black, white, mint `#b8f5d0`, Space Grotesk and Inter, light and dark. Mobile-first: unprefixed classes are the phone layout | The owner's choice, 2026-12-15. One vocabulary for every screen, phone-first by default. Costs a build plugin and long class lists. See [[ADR-0011 Tailwind CSS For Styling]] | Scoped Svelte CSS (the first choice, until the owner asked for Tailwind); Tailwind's default palette, which brings colours that are not Kairan's. |
| Testing | Vitest for rules and server code, Playwright for flows at phone and laptop width, the labelled set for the mediator | Rounds and clashes are all edge cases; two people acting in two browsers is the real test. Costs browser downloads on every computer that pushes. | Unit tests alone — cannot prove two people see the right thing. |
| Lint / format / typecheck | ESLint, Prettier, svelte-check, as offered by the `sv` scaffolder | The maintained Svelte set. Costs three tools. | Biome — recheck its `.svelte` support at setup. |
| CI | GitHub Actions on Linux for a pull request that changes the app, within GitHub Free's allowance; one that changes only notes starts nothing. The pre-push hook also runs the checks before every push: lint, typecheck, unit and browser tests, the build and the Netlify check | Costs nothing: GitHub's standard runners are free for a public repository, which Kairan's is since 2026-12-24, and runs start since then (while it was private, a billing hold stopped them). The security gate refuses a push made through Claude that skips the hook. Costs any check on macOS, and tateru's self-test on GitHub. See [[ADR-0027 App Checks On GitHub For Code Pull Requests]] and [[ADR-0025 Checks Run Before Each Push Not On GitHub]] | GitHub Actions on every push and pull request (until 2026-12-17), which checked a merge's tree twice; the pre-push hook alone (2026-12-17 and 18). |
| Hosting / deploy | Netlify Free, deployed on purpose from a `deploy` branch | $0 and proven in Payday. Costs 15 of 300 monthly credits per deploy. | See [[ADR-0001 Same Hosting As Payday]]. |
| Secrets / env | `.env` locally, ignored by git; documented empty in `.env.example`; Netlify settings in production | The database password and the Claude key must never be committed. | A secrets manager — too much for one owner. |

## Module boundaries

Parts that change for different reasons are kept apart:

- **rules** — pure functions for rounds, answers, clashes and freshness. No database, no clock, no AI.
- **data** — schema, migrations, and the one function that writes state together with its event.
- **services** — what a person can do, each checking access first. The web and MCP both call these.
- **mediator** — one interface, the Claude adapter, the labelled set.
- **web** and **mcp** — two thin ways in.
- **jobs** — the scheduled and background functions, which call services.

Pages are rendered by the server from the database. Forms work before scripts load and are enhanced
after.

## Performance budget

| Budget | Target | Measured on | Status |
|---|---|---|---|
| Cold open of a document to readable text | ≤ 2.5 s | A phone on 4G, production | 0.98, 0.98 and 1.01 s after the Dashboard and the document page, 2026-12-23. 1.38, 1.24 and 1.38 s after the invite-only work, 2026-12-21. 1.08, 1.19 and 0.98 s after Phase 5, 2026-12-20. 1.40, 1.44 and 1.65 s after Phase 4, 2026-12-20, measured in turn with Phase 3's code, which read 1.09, 1.02 and 1.58 s; one Phase 4 run straight after the full test run read 2.36 s. 0.90 s on a simulated slow-4G phone against this computer, with 100 steps, 20 members and 5,000 events, 2026-12-19, after Phase 2. Phase 1's code read 2.6 s on the same check that day: this computer's slowest of five varies widely. After Phase 3 the computer was too busy to judge it: 2.6 to 4.1 s for Phase 3's code and 3.1 to 3.6 s for Phase 2's, measured in turn. A real phone on the live site: not yet measured |
| Server time to build the document page, p95 | ≤ 200 ms with 100 steps, 20 members and 5,000 events | 100 requests; locally, then production | 66.6, 82.7 and 86.2 ms over 100 requests after the Dashboard and the document page, 2026-12-23. 82.9, 105.2 and 104.0 ms over 100 requests after the invite-only work, 2026-12-21. 77.6, 87.7 and 88.8 ms over 100 requests after Phase 5, 2026-12-20. 114.7, 108.3 and 113.4 ms over 100 requests after Phase 4, 2026-12-20, measured in turn with Phase 3's code, which read 86.4, 83.9 and 101.7 ms: about 20 ms more, not yet traced to one of the parts Phase 4 added to the page. One Phase 4 run straight after the full test run read 192.4 ms. 180.0 and 184.7 ms over 100 requests after Phase 3, 2026-12-19, measured in turn with Phase 2's code, which read 167.5 and 149.7 ms: the notices bar each page now shows costs about 20 to 30 ms. Two more runs read 184.8 and 218.2 ms, the second over, on a busy computer. 143.8 ms, database in the same process, 2026-12-19, after Phase 2; Phase 1's code read 114 ms that day. The page now also reads what the clash checker found. The 6 ms of 2026-12-15 timed the redirect to sign in, not the page. Production: not yet measured |
| Submit to "submitted" shown, p95 | ≤ 500 ms, the AI check not included | Production | not yet measured |
| Clash check finished after submit, p95 | ≤ 30 s for a 50-step SOP | Production, real model | not yet measured |
| Live notice signal after the event, p95 | ≤ 2 s | Production, a listening assistant | on this computer, Ana's open Dashboard shows Ben's change within 2 seconds (live-notices.e2e.ts), 2026-12-19. Production: not yet measured; the published signal is switched off until the Supabase test |
| JavaScript for the document page | ≤ 80 KB gzipped | Production build output | 80.0 KB after keeping picks made before the script starts, 2026-12-23, inside the budget with nothing to spare: the root layout notes the fields changed before then and puts them back, about 0.4 KB, and its two header links now write their classes in the markup, 27 bytes less. 79.6 KB after the Dashboard and the document page, 2026-12-23: the new parts first read 80.1 KB; writing the panel's class names into its markup, and handing the "Why?" peek its width handle from the page, brought it under. 79.9 KB after the invite-only work, 2026-12-21: one page for both sign-in callbacks, and the public link page no longer splits the document text's view into a file of its own ([[ADR-0046 Routes Stay In The Browser]]); 80.2 KB before, and 0.1 KB is left. 79.4 KB after Phase 5, 2026-12-20. 79.3 KB after Phase 4, 2026-12-20: the owner's panel loads only where it is used. 79.9 KB after Phase 3, 2026-12-19: the live listener loads lazily, and 0.1 KB is left. 78.7 KB after Phase 2: the clash checker's parts load only on documents that have them, which took it back from 85.6 KB. The 37.5 KB of 2026-12-15 was the sign-in page's |

## Mediator quality bar

Held like the performance budget, measured on the labelled set from [[Clash Judgement Spike]]:

| Measure | Bar |
|---|---|
| Real contradictions caught | ≥ 95% |
| Flags that are real contradictions | ≥ 90% |
| Quotes that appear word for word in the text | 100%, enforced by code |

Since 2026-12-24 the repository is public, and the held-back set in it with it: anyone, and any AI model that
learns from public code, may have read it. A new held-back set, kept out of git, is needed before a scoring run
can count.

## Data model sketch

```mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBERSHIP : has
  PERSON ||--o{ MEMBERSHIP : holds
  ORGANIZATION ||--o{ DOCUMENT : owns
  ORGANIZATION ||--o{ ROLE : defines
  ROLE ||--o{ ROLE_PERMISSION : grants
  PERMISSION ||--o{ ROLE_PERMISSION : included
  ROLE ||--o{ MEMBERSHIP : assigned
  ORGANIZATION ||--o{ DEPARTMENT : groups
  DEPARTMENT ||--o{ DEPARTMENT_MEMBER : has
  MEMBERSHIP ||--o{ DEPARTMENT_MEMBER : joins
  DEPARTMENT ||--o{ PLACEMENT : holds
  DOCUMENT ||--o{ PLACEMENT : placed
  DOCUMENT ||--o{ ACCESS : grants
  PERSON ||--o{ ACCESS : receives
  DOCUMENT ||--o{ SECTION : contains
  PERSON ||--o{ DRAFT : keeps
  DRAFT ||--o{ DRAFT_CHANGE : holds
  DOCUMENT ||--o{ BATCH : raises
  BATCH ||--o{ SUBMISSION : carries
  SUBMISSION ||--o{ RESPONSE : receives
  SUBMISSION ||--o{ FINDING : gets
  CONFLICT ||--o{ POSITION : has
  SUBMISSION ||--o{ POSITION : starts
  DOCUMENT ||--o{ EVENT : records
  PERSON ||--o{ AGENT_TOKEN : issues
```

- A permission is one row of a fixed list named `<area>:<action>`: for now `doc:read`, `doc:edit`,
  `doc:approve`, `doc:delete`. A role is a team's named set of permissions; viewer, editor and
  approver are built in, cannot be deleted, and only gain permissions. A membership, a department
  (for every document placed in it) and an access row (a direct share of one document) each hold one
  role. The organization records its owner. How they combine:
  [[ADR-0013 Roles Are Sets Of Permissions]].
- A section is one top-level Markdown block (a heading, paragraph, list item, table, code block,
  quote or callout), with its Markdown, position, last editor and last reviewed. A document's `.md`
  file is its sections in order; `[[links]]` between documents are tracked by document
  ([[ADR-0014 Documents Are Markdown Files]]).
- A submission is one change (edit, add, remove, move) with before, after, reason and via agent.
- A response is agree, object or silent, with a reason when objecting.
- A conflict is open, settled or unresolved, and holds any number of positions.
- An event is append-only: type, actor label, via agent, time, before, after, reason.

## Decisions

| # | Decision | Choice | ADR |
|---|---|---|---|
| 1 | Hosting and database | Netlify and Supabase, free plans. Chosen by the owner | [[ADR-0001 Same Hosting As Payday]] |
| 2 | Mediator AI | Claude on the owner's key. Chosen by the owner | [[ADR-0002 Claude As The V1 Mediator]] |
| 3 | Sign-in | Password and invite links. Chosen by the owner. On 2026-12-21 the owner added Google and GitHub, and a team only by invite or approved request | [[ADR-0003 Password Sign-In And Invite Links]], superseded by [[ADR-0045 Sign-In With Google And GitHub]]; [[ADR-0044 Invite-Only Teams And Solo Accounts]] |
| 4 | What a line is | One step is one section. Superseded by 14 | [[ADR-0004 One SOP Step Is One Section]] |
| 5 | The record | One log beside state tables | [[ADR-0005 One Event Log With Current-State Tables]] |
| 6 | Gaps in the twelve rules | Ten answers | [[ADR-0006 Rules The Spec Leaves Open]] |
| 7 | Deadlines | On schedule and on read | [[ADR-0007 Deadlines Close On Schedule And On Read]] |
| 8 | How the mediator runs | After submit, advising only | [[ADR-0008 The Mediator Runs After Submit And Only Advises]] |
| 9 | Agent sign-in | Tokens first | [[ADR-0009 Personal Access Tokens For Agents]] |
| 10 | Background jobs | A shared secret; strangers are refused | [[ADR-0010 Background Jobs Answer Only To Kairan]] |
| 11 | Styling | Tailwind CSS 4 with the spec page's tokens only. Chosen by the owner | [[ADR-0011 Tailwind CSS For Styling]] |
| 12 | Team and departments | Team roles, one role per department, direct shares; departments in v1. Chosen by the owner. Superseded by 13 | [[ADR-0012 Team Department And Document Access]] |
| 13 | Roles and permissions | Roles are a team's named sets of permissions kept in tables; viewer, editor and approver built in, only ever growing; same three levels as 12. Chosen by the owner | [[ADR-0013 Roles Are Sets Of Permissions]] |
| 14 | What a document is | Markdown, edited as text; a section is one Markdown block; downloads as `.md`, HTML, PDF, Word and Obsidian vaults. Chosen by the owner | [[ADR-0014 Documents Are Markdown Files]] |
| 15 | How a document looks | One house style matching the app; a reader's "Kairan style" switch shows plain Markdown; HTML and PDF downloads ask which; no author styling is ever applied; titles unique per team, accepting that a taken title is revealed. Chosen by the owner | [[ADR-0015 One House Style For Documents]] |
| 16 | Who sees a new document | The creator picks the whole team or several of their departments, and shares with members as viewer or editor; the team owner also invites outsiders by a personal link to copy, shown once. Chosen by the owner | [[ADR-0016 Choosing Who Sees A New Document]] |
| 17 | Importing files | Word, PDF, web pages, Markdown and text up to 5 MB, read into Markdown in the person's browser (Markdown and text on the server) as a private draft of a new document; new documents save themselves as drafts while written | [[ADR-0017 Importing Files Into New Drafts]] |
| 18 | Agreeing and history on a document | A panel beside each document: Pending, Conflicts, History, each change shown old against new down to the word; rounds (48 hours, silence agrees, more than half objecting sends it back) only where the team owner switches the gate on for a department or the whole team; the team owner edits directly, recorded, leaving waiting changes as they are; same-step clashes without AI until Phase 2. Chosen by the owner. On 2026-12-23 the owner made the panel an overview: Pending, Conflicts and the latest three changes, with every change, old against new, on the activity page one link away, and "Why?" opening beside the text | [[ADR-0018 Activity Panel Approval Gate And Owner Edits]]; [[ADR-0047 Activity Panel Is An Overview]] |
| 19 | When a round goes out | A change goes out at once on a document where none did in the last interval (a day, changeable per document), else with the others when it is up; each change is settled by its own answers, and goes back when the text it changes has moved on. Filled in while building, to confirm | [[ADR-0019 How Rounds Go Out And Close]] |
| 20 | Settling a same-step clash | Each author keeps theirs, accepts another or writes a combined version, which asks people again; neither change is official until a person settles it, also past its deadline; the team owner can settle it. Main rules told to the owner, details filled in while building, to confirm | [[ADR-0020 Settling Same-Step Clashes]] |

## Open questions

> [!question]
> - Do daily rounds and 48-hour deadlines suit most teams? Is 90 days right for freshness?
> - Price points for the two plans, and which models join the supported list.
> - Is kairanhq.com owned? Not yet (the owner, 2026-12-21): Kairan goes live on a free `netlify.app` address,
>   and email waits for a domain ([[ADR-0043 Resend Email And OpenAI As Second AI Company]]).
> - Does the Claude app accept a personal access token?

> [!warning] Building before the interviews
> The spec says to interview 5 to 10 teams before building. The owner asked to build on 2026-12-15.
> Phases 0 and 1 cost time and no money, so the interviews can run beside them; their answers matter
> most before Phase 2.

## Traceability

| Idea | Epic | Phase |
|---|---|---|
| [[Append-Only Event Log]] | [[Walking Skeleton]], [[Decision Record Beside The Document]], [[Safe To Rely On]] | 0, 1, 5 |
| [[Contradiction Detection]] | [[Clash Judgement Spike]], [[Clash Check On Submit]] | 0, 2 |
| [[Accounts And Invite Links]] | [[Accounts And Document Access]] | 1 |
| [[Roles Per Document]] | [[Accounts And Document Access]], [[Departments And Document Sharing]], [[Gated Documents And Overrides]] | 1, 4 |
| [[Departments And Org-Wide Access]] | [[Departments And Document Sharing]] | 1 |
| [[Private Drafts And Explicit Submit]], [[Markdown As The Backbone]] | [[SOP Editor With Drafts]] | 1 |
| [[Linked Documents]] | [[SOP Editor With Drafts]], [[Downloads And Obsidian Vaults]] | 1 |
| [[Downloads In Any Format]] | [[Downloads And Obsidian Vaults]] | 1 |
| [[Batched Approval With Deadlines]], [[Silence Counts As Yes]], [[Majority Objection Sends It Back]] | [[Approval Rounds]] | 1 |
| [[Per-Line Decision Record]] | [[Decision Record Beside The Document]] | 1 |
| [[Relayed Negotiation]], [[Clashes Stay Visible]] | [[Settling A Clash]] | 2 |
| [[Final Wording Pass]] | [[Wording And Combined Versions]] | 2 |
| [[MCP Server For Agents]] | [[Agent Access]], [[Kairan Tools For Agents]] | 3 |
| [[Owner Gating And Overrides]] | [[Gated Documents And Overrides]] | 4 |
| [[Reopen With A Reason]] | [[Reopening Approved Lines]] | 4 |
| [[Freshness Checks]], [[Draft Collision Warnings]] | [[Freshness And Draft Warnings]] | 4 |
| [[Bring Your Own AI Key]] | [[Own AI Key Per Workspace]] | 5 |
| [[Invite-Only Teams And Access Requests]], [[Solo Accounts]] | [[Access Requests And Solo Accounts]] | 5 |
| [[Public Read-Only Links]] | [[Public Links For Solo Documents]] | 5 |
| [[Google And GitHub Sign-In]] | [[Sign-In With Google And GitHub]] | 5 |
| [[Security Event Log]], [[Compliance Exports And Erasure]] | [[Audit Log And Security Events]] | 6 |
| [[Two-Step Sign-In]] | [[Two-Step Sign-In Required By Teams]] | 6 |
| [[Company Single Sign-On]] | [[Single Sign-On And Provisioning]] | 6 |
| [[Team Lifecycle]] | [[Team Ownership And Policies]] | 6 |
| [[Security Policy And Operations]] | [[Disclosure Terms And Operations]] | 6 |

## Setup log

Appended by `/setup` after each run, dated.

### 2026-12-15 — Phase 0, first run

Built in `app/`: the document page, the append-only record, migrations, the scheduled and background
jobs, the checks, and the clash checker with 72 labelled cases. Versions are in
`app/pnpm-lock.yaml`.

- **Ran green:** lint, types, 94 unit tests, 12 browser tests (iPhone, Android, laptop), the Netlify
  build and a call to it. A fresh clone with an empty package store was running 28 seconds later.
- **Proven once by hand:** Netlify's own packager lists the site, the scheduled job and the background
  job, and the packaged jobs start. Migrations, seeding and both jobs ran over a real Postgres
  connection. A broken migration was refused and left nothing behind. The push check blocked a push
  after the record's protection was weakened on purpose.
- **Not done:** no model has been scored, which needs the owner's Claude sign-in. Nothing has run on
  GitHub, Netlify or Supabase, which need the owner's yes.
- **Added to the plan:** [[ADR-0010 Background Jobs Answer Only To Kairan]].
- **Put off:** the `/management` dashboard, until Phase 1 gives the app its own controls to build it
  from.
- **Known:** `pnpm audit` reports one moderate issue, in an old esbuild inside `drizzle-kit`. It
  concerns that copy's web server, which is never started here, and it is not in the published site.

### 2026-12-19 — Phase 1, verified

Built in `app/` in 81356d6 and 03632db: archiving, deadlines in the reader's own time zone, the offer
to submit a finished draft, the editor by keyboard alone, import limits, the record of where each step
goes with a replay test (migration 0013), the "Why?" of each line, Obsidian vault zips, and every
action proven permission by permission. A browser test plays three people to an official SOP.

- **Ran green:** lint, types, 817 unit tests, the build and the Netlify check. In the full browser
  run 356 tests passed and 2 failed, each only beside the others: a long role name covered the
  Remove button on a phone's Team page, fixed in 255ac00, and a test's own server took 43 s to
  start where its setup allowed 30, now given longer. The clash checker's Phase 2 tests, unfinished
  beside this code, are not counted.
- **Performance budget:** measured with 100 steps, 20 members and 5,000 events; see the table. The
  2026-12-15 figures had measured the redirect to sign in, and the check now builds a real 100-step
  document. Scripts are at 79.6 KB of 80: the next addition to the document page must pay for itself.
- **Not done:** migration 0013 is not on Supabase, which needs the owner's yes before any release.
  Nothing is deployed.
- **Added to the plan:** [[ADR-0028 The Record Says Where Each Step Goes]],
  [[ADR-0029 Archiving A Document]], [[ADR-0030 The Reader's Time Zone Comes From Their Browser]].

### 2026-12-19 — Phase 2, built on its branch

Built in `app/` in 707f221, 2597dbe, 4f60b64, 0726213, 4f49039, 4e189fd, b02b47a, 7f849f4, b147d35
and the two performance commits after it: the clash checker's waiting line and its worker, a free
practice checker on a computer and one place that picks the checker, clashes the checker finds stored
and judged open on read, each side told the other's words and reason, answers to keep, accept,
propose or say "not a clash", an official line's last editor asked, ties broken with a reason, wording
suggestions and a wording pass offered as drafts, combined versions on request, and every relay and
reply in the record. The local demo has a "Day one handover" to try it on.

- **Ran green:** lint, types, 1,271 unit tests, the build and the Netlify check. In the full browser
  run 389 tests passed and 1 failed: on an iPhone a visit away from a page still fetching a clash
  part's code logged an error. The part now waits that visit out; that test passed 3 of 3 alone, and
  the 36 browser tests of the pages with those parts passed.
- **Performance budget:** see the table. The clash parts first took the document page's scripts to
  85.6 KB of 80; they now load only on documents that have them.
- **Not done:** the two exit criteria that need the real model, the spec's demo and the scores on the
  labelled set, wait for the owner's yes: each is a paid run. So do three tasks: the 30 seconds of
  TSK-F61FD0, the hostile cases of TSK-5B45B9 and the wording score of TSK-735E13. Migration 0014 is not on Supabase, which needs the owner's yes before any
  release. Nothing is deployed.
- **Added to the plan:** [[ADR-0031 How The Clash Checker Is Picked]],
  [[ADR-0032 Settling Clashes The Checker Finds]].

### 2026-12-19 — Phase 3, built on its branch

Built in `app/` in 89d3690, baa9e8a, 1c5f9a3, a97b20a, b25a9c3, a391c07, 24eb413, 573ff28, 44be698,
7667c5c, 8d35a43, 50d28b8, b433f51, 83cfe8d, 916ab15 and 7478fc2: personal keys made and withdrawn on the Account
page and checked on every request; the `/mcp` endpoint with `read_document`, `get_decision_record`,
`save_draft`, `submit_update`, `get_pending`, `respond` and `get_updates`, on the pages' own service
functions; work through a key recorded as the person and named in History; notices written with every
event others can see, the Dashboard's list and a live bar on every page; the `kairan-live` helper for
Claude Code; email after 15 minutes and before deadlines, with an outbox page on a computer; notice
choices on the Account page; and the published live signal, written for Supabase Realtime and switched off.

- **Ran green:** lint, types, 1,565 unit tests, the build and the Netlify check. In the full browser
  run 423 tests passed, 53 were skipped and 3 failed: the archive test, on each device, found the
  archived document's title in the new notices bar and took it for the document list. It now looks for
  the list entry by its address, and passed on all three.
- **Performance budget:** see the table. The notices bar on every page adds about 20 to 30 ms of server
  time; one run of four went over 200 ms on a busy computer. The document page's scripts are at 79.9 KB
  of 80, so Phase 4's parts must load only where they are used.
- **Not done:** three tasks need the owner: one run inside Claude Code itself (the first exit
  criterion and TSK-BAE3A1, and with it Ana told within seconds), the Supabase test for published live
  signals (TSK-B9F038), and an email service with a sending address (TSK-2B288C), which the last exit
  criterion needs. Migrations 0015 and 0016 are not on Supabase, which needs the owner's yes before any
  release. Nothing is deployed.
- **Added to the plan:** [[ADR-0034 Assistants Work Through Personal Keys]],
  [[ADR-0035 Live Notices And Email On A Laptop]],
  [[ADR-0036 Published Live Signals Through Supabase Realtime]] (proposed until the Supabase test).
  [[ADR-0009 Personal Access Tokens For Agents]] is accepted.

### 2026-12-20 — Phase 4, built on its branch

Built in `app/` in 512c073, 0e6282b, f255c7a, 9dc6aaf, ed832b0, b38a88e, a887a9b, 65792c3, 9324fcc, 27c354c,
e726722, 2633fbb, 99270b1 and 770b03c: a document's owner and sign-off, set on its Owner page with a reason;
changes that wait for the owner, who approves or turns them down with a reason; overrides over objections, with
a reason every reader sees; the document owner settling clashes and ties; asking to reopen a line after reading
its record; freshness windows, one ask per lapsed step from the scheduled job and confirming on the Fresh page;
drafts that remember the text they started from, warn their author and list what became official since;
`request_reopen`, `confirm_section` and the owner's answer through `respond`; and the demo with Fay.

- **Ran green:** lint, types, 1,803 unit tests, 468 browser tests (53 skipped, none failed), the build and
  the Netlify check. Before that, two owner sign-off browser tests failed once the demo gave the approver a
  document of their own: one read every owner row on the Dashboard, and one moved on before its last answer
  was taken. Both now look only at their own document and wait for the answer.
- **Performance budget:** see the table. The document page's server time is about 20 ms higher than Phase 3's
  code, measured in turn, and well inside the budget. Its scripts went down to 79.3 KB: the owner's panel
  loads only where it is used.
- **Not done:** migrations 0017 and 0018 are not on Supabase, which needs the owner's yes before any release.
  Nothing is deployed.
- **Added to the plan:** [[ADR-0037 Document Owners Sign-Off And Overrides]] and
  [[ADR-0038 Reopening Freshness And Draft Warnings]], both accepted with what the build settled and its known
  limits. ADR-0037 asks the owner three questions.

### 2026-12-20 — Phase 5, built on its branch

Built in `app/` in 50cbf85, ac82722, 56f2408, 62d3d42, 4364679, 6a52a63, c85039f, 76fed29, d3bb3de, 5c83fe9 and
711e2bc: a signed full copy of a team for its owner, and `pnpm restore` to put it into an empty database; access
reset links the team owner makes for a member; a public privacy page; every check costed, with a Costs page, a
monthly limit per team and Kairan's own ceilings; accessibility checks on the main screens; a team's own AI key
that runs only a model with a recorded passing score, and says when it fails; and the demo's Customer promises
document. Then a security review of the whole app ([[ADR-0042 The Phase 5 Security Review]]) and its fixes in
7402ba2, cda4fed and 443ae7d; c9e0622, 41cf38b and 7a42e4c for tests, and in 7a42e4c the one slip they found.

- **Ran green:** lint, types, 2,007 unit tests, 519 browser tests (59 skipped), the build and the Netlify check,
  at 443ae7d. Three browser tests failed in that run and passed alone: two iPhone pages were cut off by the page
  loading itself again, and on one laptop layout check a draft another test had left pushed the Kairan style
  switch onto a line of its own, out from under the pencil. The Costs test, which had failed that way twice, now
  lets each page settle, and passed 24 of 24 on iPhone. The push's own run then found a unit test whose stand-in
  for the API dropped idle connections (41cf38b), and two browser tests that other tests disturbed (7a42e4c); in
  7a42e4c the switch also stays under the pencil on a wide screen.
- **Performance budget:** see the table, three runs with nothing else running. The document page's server time
  read 78 to 89 ms, below Phase 4's figures, which were taken at another time and not side by side with these. Its
  scripts are 79.4 KB, 0.6 KB under the budget.
- **Not done:** an organization running the mediator on its own key needs a model with a passing score on the
  held-back set, a paid run that waits for the owner's yes, so no model is offered yet (TSK-1AA277). Migrations
  0019 and 0020 are not on Supabase, which needs the owner's yes. The month with a real team comes at release.
  Nothing is deployed.
- **Added to the plan:** [[ADR-0039 A Full Copy Of A Team And Its Restore]], [[ADR-0040 Check Costs The Monthly Cap And The Team Key]],
  [[ADR-0041 Access Reset Links]] and [[ADR-0042 The Phase 5 Security Review]], all accepted with what the build
  settled. ADR-0042 asks the owner to set a monthly spend limit on the AI company's account before a key goes on
  the published site.

### 2026-12-21 — Phase 5, invite-only teams, solo accounts, public links and Google and GitHub sign-in

Built on the branch `invite-only-access` and merged into develop in #57, at the owner's request of the same day ("it should only be via
invite"), with the owner's answers to the open questions: a link opens for anyone, read-only; an approved
request starts the person's own team; a solo account invited later joins with the same sign-in; and the
"Coming soon" buttons made to work, both. In a194deb the plan and migration 0021; in ec4391f Resend and the
OpenAI adapter; in 3af5b58 access requests, solo accounts, public links and Google and GitHub sign-in; in 0f2ba2d
and c10b288 what the security review and the checks asked for afterwards, the script budget among them; in
d437f41 a public link test that lets a 404 page finish loading before the next visit.

- **Ran:** lint, types, 2,170 unit tests, the build and the Netlify check, all green; the Netlify check now also
  proves the published build has no sign-in stand-in and no provider not set up. Of the browser tests, 560 passed
  and 59 were skipped. One, the team owner's accessibility check on iPhone, lost its connection to the test
  server mid-page; run alone it passed. At the push of d437f41, the last commit, every browser test passed: 561,
  with 59 skipped.
- **Performance budget:** the document page's scripts read 80.2 KB with the new pages, over the 80 KB budget:
  each page lengthens the route list every page carries, and the public link page split the document text's
  view into a file of its own. One page for both sign-in callbacks, and that view kept in the document page's
  file ([[ADR-0046 Routes Stay In The Browser]]), brought it to 79.9 KB. Asking the server for routes was
  built and dropped: on an iPhone a failed route request left a tap doing nothing. Server time read
  82.9, 105.2 and 104.0 ms and the slow-4G open 1.38, 1.24 and 1.38 s.
- **Not done:** the Resend account, a sending address and a domain, and the Google and GitHub apps: only the
  owner can make them, and each has its settings in `.env.example`. The paid scoring run that would offer a model
  for a team's own key, Claude or OpenAI, waits for the owner's yes. Migrations 0021 and 0022 are on
  Supabase since 2026-12-21, with the owner's yes. Nothing is deployed.
- **Added to the plan:** [[ADR-0043 Resend Email And OpenAI As Second AI Company]],
  [[ADR-0044 Invite-Only Teams And Solo Accounts]] and [[ADR-0045 Sign-In With Google And GitHub]], accepted
  with what the build settled, and [[ADR-0046 Routes Stay In The Browser]].
