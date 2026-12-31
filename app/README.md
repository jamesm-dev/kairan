# Kairan, the app

A shared team document where an AI mediator catches contradictions, the people involved settle them,
and every line keeps the reason it says what it says.

Phases 0 to 5 are built: accounts and teams, editing with approval rounds, the clash checker and settling
what it finds, History, assistants that work through a personal key with live notices, and owners: a person
who signs off a document's changes, overrides over objections, reopening a line, and steps that are asked about
again when they get old. Then what a real team needs: costs and a monthly limit, a full copy of the team, access
reset links, a privacy page, teams only by invite or an approved request, solo accounts that share by a read-only
link, and Google and GitHub sign-in. Nothing is released yet. Everything runs on your own computer, as below.

Every command below runs in this folder, `app/`.

## Run it

You need [Node.js](https://nodejs.org) 24 or newer. Nothing else: no database, no account, no `.env`.

```sh
corepack enable        # once per computer: gives you pnpm, in the version this project uses
pnpm install
pnpm dev
```

Open the address it prints. Your data is kept in `.pglite/`; delete that folder to start again.

If `corepack` is not found (Node 25 and later leave it out), run `npm install -g corepack` first.

## Check it

| Command          | What it does                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `pnpm lint`      | Formatting and code rules. `pnpm format` fixes the formatting                                 |
| `pnpm check`     | Types                                                                                         |
| `pnpm test:unit` | Tests of the rules, the database, the jobs and the clash set. One file: `pnpm test:unit jobs` |
| `pnpm test:e2e`  | The built app in an iPhone, an Android and a laptop browser. Once first: `pnpm e2e:browsers`  |
| `pnpm test`      | Both of the above                                                                             |
| `pnpm build`     | The build that Netlify publishes. `pnpm test:netlify` then calls it                           |
| `pnpm perf`      | The performance budget, on a document of 100 steps. `pnpm perf <address>` measures any page   |

A push runs all of them except the last, on the computer that pushes, and stops if one fails. GitHub
runs them again, on Linux, for a pull request that changes the app; one that changes only notes starts
nothing ([ADR-0027](../.idea/decisions/ADR-0027%20App%20Checks%20On%20GitHub%20For%20Code%20Pull%20Requests.md)).

## The clash checker

`evals/mediator/cases/` holds 72 made-up disagreements with the right answers: 48 in `dev.json` for
working on the instructions, 24 in `holdout.json` for judging them. **Do not read `holdout.json` if
you change the instructions**, or its score stops meaning anything.

```sh
pnpm eval:mediator                                         # the free practice checker, no network
pnpm eval:mediator --task wording                          # do its suggested wordings keep the meaning?
pnpm eval:mediator --mediator claude --limit 3             # a cheap first try with Claude
pnpm eval:mediator --mediator claude --runs 3              # the dev set, three times
pnpm eval:mediator --mediator claude --set holdout --runs 3
```

Only `--mediator claude` calls the Claude API, and it costs money; `--model` and `--effort` work only with it. Sign in with `ant auth login`, or put
`ANTHROPIC_API_KEY=` and your key in a file named `.env` here, which git ignores.
Scores are saved in `evals/mediator/results/`.

## Which clash checker runs, and where

One place picks it: `src/lib/server/mediator/choose.ts`, from `MEDIATOR`, where Kairan runs and the keys it has
([ADR-0031](../.idea/decisions/ADR-0031%20How%20The%20Clash%20Checker%20Is%20Picked.md)).

- On a laptop, with nothing set, it is the free practice checker: a plain program, no network, no cost. Every
  change you submit is checked by it, and what it finds says "practice" everywhere.
- `MEDIATOR=claude` is the only way a laptop makes a paid call. An `ANTHROPIC_API_KEY` in `.env` alone never does.
- `MEDIATOR=off` turns checking off. Everything else in Kairan works the same, and each change reads "The clash
  checker is off".
- On the published site, with nothing set, it is Claude on Kairan's own key, or off when there is no key.
  ADR-0031 has the whole table, amended by ADR-0040: a team's own saved key is used only for a model with a passing
  score in `evals/mediator/scores.json` (see "A team's own key" under Phase 5), and none is recorded yet.
- The browser tests always use the practice checker (the `ai-off` project turns it off), whatever `.env` says,
  so running them never costs money.

The worker that does the checking runs on a laptop inside the dev server, started after each change is saved,
with a timer of about 10 seconds that picks up what is due later. Published, it is the `check-background`
Netlify function, started by each change and by the 15-minute `tick`. Unit tests never start either.

## Try the clash checker on the demo

The demo is only in a local copy. Sign-in shows the demo account; the others use the same password.

1. Run `pnpm dev`, open the address it prints and sign in as `editor@kairan.test` with `demo-password`.
2. Open the document **Day one handover**. It has three people's steps, and its team turns the approval gate on,
   so a change waits for agreement. The line "Laptop on day 1" was last edited by `writer@kairan.test`.
3. Edit the line to say "Laptop on day 3", give a reason, and submit it. Within a few seconds the practice
   checker finds that "day 3" and "day 1" clash.
4. Sign out and sign in as `writer@kairan.test`. The clash is waiting for you, with the other person's words and
   reason quoted. Keep your line, accept theirs, or say it is not a clash.
5. Start again by deleting `.pglite/`. `demo@kairan.test` is the team owner and sees everything.

## Phase 5: ready for a real team

### Try Phase 5 on your computer

Phase 5 adds what a real team needs: what checks cost and a monthly limit, a full copy of the team to keep, access reset links for someone who lost their password, and a privacy page. Run `pnpm dev` in `app/`. The demo is only in a local copy; everyone uses the password `demo-password`, and you sign in as `demo@kairan.test`, the team owner, for steps 1 to 3.

The demo has a document, **Customer promises**, that the owner changed four times last month and three times this month. The free practice checker checked each change at the time, so Costs has both months. The limit is set $5 above this month's estimate, room for a few hundred practice checks, and `viewer@kairan.test` has an open access reset link.

1. **Costs and the limit.** Open Team, then Costs. This month and last month show by who paid and by model, with a row marked "practice, no money spent". Set the limit to 0, change any document (for example, edit one of your own), and open its Activity: the change says "Not checked yet: this team's monthly limit for checks is reached", and the Dashboard says checks are waiting. Put the limit back (the page showed the old value first) and the check runs within a minute.
2. **A full copy.** Open Team, then Team data, press Download, give your password, and download the zip. A team makes one copy every ten minutes and ten a day, so a second try straight away says to wait. To put it back, follow "The full copy of a team, and putting it back" below: make `app/.env.restore`, then `pnpm restore <the zip> --check`, which reads and tries everything and writes nothing.
3. **A reset link, end to end.** On Team, a member shows "Access reset link open until …" with Withdraw: that is the link the demo made for `viewer@kairan.test` (it lasts 24 hours from when the demo was made; its address was never kept). To try one, press "Reset access" beside `lead@kairan.test`, copy the link (it shows once), and open it in a private window. Choose a new password, see the ten new recovery codes, and sign in with it. This changes that person's demo password: delete `.pglite/` to start again.
4. **The privacy page.** Open `/privacy` signed out: what Kairan keeps, what goes to the AI company, the cookies, and how long things are kept.
5. **Accessibility.** In `app/`, `pnpm test:e2e --project=iphone tests/a11y.e2e.ts` checks the main screens with axe, signed out and signed in, and walks the keyboard from sign-in to another member agreeing.

The demo's Phase 5 pieces are made through the same services as anything else, once: starting the dev server again adds nothing. The proof is `src/lib/server/accounts/demo.test.ts` and `tests/phase5-demo.e2e.ts`.

### Try invite-only teams, solo accounts, links and Google or GitHub (ADR-0044, ADR-0045)

Teams are by invitation now. A person asks for access; a site admin approves; the approval's link signs them up
and starts their team. Anyone else who signs up gets a solo account: their own documents, shared only by a
read-only link. Run `pnpm dev` in `app/`; everyone in the demo uses the password `demo-password`.

1. **Ask for access.** Signed out (a private window), open `/request-access` and send your email, role and a
   team name. The answer is the same thank-you whoever asks.
2. **Approve it.** Sign in as `demo@kairan.test`, the demo's site admin: the sidebar has **Access requests**.
   Approve the request: its link shows once, to copy (and an email waits in `/dev/outbox`). Open the link in the
   private window, choose a password, save the recovery codes and press **Start** with the team's name. You are
   the owner of a new team.
3. **A solo account.** Sign in as `solo@kairan.test`, or sign up with any new address. There is no Team page and
   no AI check; the Dashboard says what the account can do. Make a document: it is official at once. On the
   document, **Share with a link** turns on a link that anyone can read signed out, at `/s/…`; making a new one
   or turning it off stops the old one at once.
4. **Google and GitHub.** On the sign-in page, **Continue with Google** or **Continue with GitHub** opens a
   stand-in page on this computer that plays the provider: type the email to sign in as. A new address gets a
   solo account and its recovery codes. An address that already has an account is never joined by itself: sign
   in as usual, then connect Google or GitHub under Account, **How you sign in**. Connecting asks for your
   password, or for a sign-in in the last 10 minutes when the account has none (ADR-0049). If the account was made
   with a password and no provider ever showed its email to be its own, the page asks first whether it is yours;
   if it is not, you can take it over, and its password, sessions, recovery codes, keys and public links go.
   Published, the real providers are used once their four settings are set (`.env.example`), and the stand-in
   does not exist.
5. **Make someone a site admin** (published, on Supabase): the command under **Who answers requests for access**,
   below, run against the database. Nothing on a page can do it.

The proofs: `tests/access-requests.e2e.ts`, `tests/solo.e2e.ts`, `tests/public-link.e2e.ts`,
`tests/sign-in-providers.e2e.ts`, and the unit tests in `src/lib/server/access-requests/`, `links/`, `sign-in/`
and `editor/solo.test.ts`.

### The full copy of a team, and putting it back

The team owner downloads one signed file of the team's documents and whole record: **Team, then Team data**
(`/team/backup`). Its Download button asks for the password again, and the answer is a zip. It is built from the written
list in `src/lib/server/backup/columns.ts`: every table and column is either copied or left out, and a test
(`columns.test.ts`) fails when the database gains one that is in neither, or a kind of entry in the record
that the list does not know. Left out: password hashes, sessions, recovery codes, assistants' keys, invite
and reset links, the sealed team key, drafts, notices and emails, the words people gave their assistants, and
wording suggestions (their entries stay, with their words empty). It is signed with a key drawn from
`TEAM_KEY_SECRET` under its own label, so without that secret the page says a full copy is not switched on
(on your computer, a secret kept next to the data stands in, as for the team key). It is built in memory, with the
size limit one published request can return; above it the page says so and nothing is half sent. A team makes
one copy every ten minutes and at most ten a day; a try past that says when to come back, before any table is read.

To put a team back, whoever runs Kairan uses a command, never a page. It goes into a database that is migrated
and nobody uses yet. The database address and the secret go in a git-ignored env file, `app/.env.restore`
(`.env.*` is ignored), which `pnpm restore` loads. **Never type either value on the command line**: it would stay
in the shell's history. Node lets a variable already set in the shell win over the file, so unset `DATABASE_URL` and
`TEAM_KEY_SECRET` in the shell first.

```
# app/.env.restore, one line each (the real values: the same TEAM_KEY_SECRET the site that made the copy used)
DATABASE_URL=<the database address>
TEAM_KEY_SECRET=<the secret>
```

```
# in app/
pnpm restore <file> --check        # reads and tries everything, writes nothing
pnpm restore <file>                # restores, then prints the owner's one-time link, once
pnpm restore --link <team id>      # makes that link again if it could not be made
```

It refuses a wrong signature, an edited file, another format or migration, a file or an unpacked table bigger
than it should be, rows of another team, a database that already holds the team or any id of the copy (an account
already there with the same id and email is kept), and writes nothing then. With no `TEAM_KEY_SECRET` it refuses
at once: nothing stands in for it. Everyone comes back with an empty password and gets in through a one-time link;
the team owner adds the team key again.

Try it on your computer, with a copy made by `pnpm dev`. A copy is signed under the secret of the place that made
it, and `pnpm dev` keeps its secret in `app/.pglite.secret` (next to its data in `app/.pglite`):

1. Download a copy from Team, then Team data, signed in as the demo owner.
2. Make `app/.env.restore` with `DATABASE_URL=.pglite-restore` (a new folder, made and migrated by the command) and
   `TEAM_KEY_SECRET=` followed by the whole text of `app/.pglite.secret`. Copy it with an editor, not a command line.
3. Run `pnpm restore <the downloaded zip> --check`, then `pnpm restore <the zip>`. The last
   step needs the access-link service of ADR-0041; without it the data is restored and it says the link was not made.
4. Delete `app/.env.restore`, and `app/.pglite-restore` when you are done.

The proof is `src/lib/server/backup/backup.test.ts`; the download is `tests/backup.e2e.ts`. The decision is ADR-0039.

### Who answers requests for access

A site admin sees the Access requests page and approves or declines each request (ADR-0044). It is made only by a command, never by a page or a setting, because an email address is not checked. The account must already exist:

```
# in app/ (the database is DATABASE_URL, from the file the command is given)
node --env-file=.env.supabase scripts/site-admin.ts grant <email>
node --env-file=.env.supabase scripts/site-admin.ts revoke <email>
```

A grant also says when the account was made and how it signs in, and warns when neither Google nor GitHub has
shown its email to be its own: whoever signed up with an address first holds it, so check it is the account you
made (ADR-0049).

### Access reset links (ADR-0041)

A person who lost their password and their recovery codes gets back in through a link the team owner makes. No email is sent.

1. As the team owner, open Team and press "Reset access" beside a member. The link is shown once: copy it and give it to them yourself, not in a chat where a preview robot opens links (opening it does not use it, but the page shows their email and team). It works once, for 24 hours. A new link withdraws the older one; "Withdraw" ends it.
2. They open it signed out (`/reset/<link>`), see whose access it is, choose a new password (the sign-up rules) and whether to withdraw their assistants' keys, and then see ten new recovery codes once. Every session of that account ends, the old codes stop working, Google and GitHub are disconnected, and the public links of their own documents stop (ADR-0049).
3. Their Account page says when the access was last reset and by whom. The record holds who it was for and by whom, never the link.

Only a SHA-256 of the link is stored. Leaving or being removed withdraws an open link, and using one checks again that the person is still in the team. The code is in `src/lib/server/accounts/reset.ts`; `makeRestoreLink` is what the restore of a full copy calls for the team owner.

### The privacy page

`/privacy` is a public page, in `src/routes/privacy/`, linked from the sign-in page and the
Account page. It is plain text with no script (`csr = false`). Every sentence on it has to stay true of the code
and the decision records: when you change what is stored, what goes to the AI company, a cookie, or what
a full copy holds, change the page in the same piece of work. `privacy.test.ts` pins the cookies it
lists and that it names no AI company the app does not call; `tests/privacy.e2e.ts` walks it with script
off.

### Costs and the monthly limits

The team owner's **Team, Costs** page adds up the checks of this month and last month, by who paid (Kairan's key
or the team's) and by model, with tokens and an estimate. It is an estimate from the tokens and a price list in
`src/lib/server/checks/prices.ts`, in calendar months (UTC), not the AI company's bill. The free practice checker
records the tokens a Claude check of the same text would use, marked "practice, no money spent".

- **The team's limit** starts at $20 a month. When the month's estimate reaches it, new checks wait, untouched,
  and each change says "Not checked yet: this team's monthly limit for checks is reached". They run, oldest first,
  when the month turns or the owner raises the limit. The team owner sees it under "Waiting for you" on the
  Dashboard; nothing is sent, because a notice always belongs to a document.
- **Kairan's ceilings** are for whoever runs Kairan: `CHECKS_TEAM_CEILING` (most one team may cost on Kairan's
  key a month, default 20 dollars) and `CHECKS_SITE_CEILING` (all teams together, default 100). A team's limit
  cannot be set above the team ceiling while Kairan pays; at the site ceiling every team's checks on Kairan's key
  wait ("Kairan's monthly limit for checks is reached"). A setting that is not a whole number stops the site from
  starting. Neither is ever read as "no limit".
- Try it on your computer: sign in as `demo@kairan.test`, open Team, Costs, set the limit to 0, change a
  document, and watch Activity say the check waits. Raise the limit and it is checked within a minute.
- A limit is read in the same transaction that takes entries, so a month can pass it only by what was already
  running (a worker takes three at a time). A call that answered and then failed is counted too: its tokens are kept
  on the entry and counted in the month of its last try, so a document whose check keeps failing still reaches the
  limit. The schedule does not start the worker for entries a limit holds.
- Known limit: an entry that failed late in one month and is taken again in the next keeps its earlier tokens, so its
  earlier spending moves into the new month, and last month's figure can drop after the fact. Only an entry still
  retrying across the turn is affected.

### A team's own key (ADR-0040 rules 8 to 10, ADR-0031 amended)

A team's saved key is used only for a model that has a recorded passing score. `evals/mediator/scores.json` lists
each model scored on the labelled set: company, model, catch rate, correct rate, failed checks, set size, day, set,
effort, runs and prompt hash. It
is read by `src/lib/server/mediator/scores.ts`, which offers an entry only when it is well formed, its company has an
adapter (Anthropic's) and it met the bar in `evals/mediator/score.ts` with no failed check. The list is empty today,
so no team key is used and the Account page says so. A team key then runs the first offered model of its company, in
file order; Kairan's own key keeps `CLAUDE_MODEL`.

- `pnpm eval:mediator --mediator claude --model <id> --set holdout --runs 3 --record` (PAID, the owner's yes first)
  adds the scored model to the file (worst of the runs), or replaces the entry of the same company and model. It
  refuses, before any call, `--mediator practice`, `--limit`, the wording task, any set but `holdout`, any effort
  but the app's, and fewer than 3 runs. The entry keeps the set, effort, runs and a hash of the clash instructions:
  a change to those instructions voids every score, and the loader offers only entries with the current hash. The change to the file is a reviewed pull request.
- A key that fails is written on the key (`team_key.failed_at`, `failure`: refused, no_credit, gone, other; never the
  company's own message) with one `key.failed` entry for the failure, not for each retry. Checks wait as before
  (30 minutes, given up after 7 days) and never move to Kairan's key. The first success clears it with
  `key.working`; saving a new key clears it too. The team owner sees it on the Dashboard and the Account page.
- The team's cap may go past Kairan's team ceiling whenever its checks run on its own key (a saved key from a company with an offered model). A failing key still counts as
  the team's own: its checks wait for it and never move to Kairan's key.

## Try Phase 4 on your computer

Phase 4 gives a document an owner who signs off its changes, lets a line be reopened after reading why it says
that, and asks about steps that have gone unchanged for too long. Run `pnpm dev` in `app/`. The demo is only in a
local copy; everyone uses the password `demo-password`:

| Person                                                          | Role in the demo                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `demo@kairan.test`                                              | The team owner, an approver, who sees everything                   |
| `approver@kairan.test`                                          | An approver, and the **owner** of the document **Equipment loans** |
| `editor@kairan.test`                                            | An editor in HR                                                    |
| `fay@kairan.test`                                               | An editor in HR who reopens a line (new in Phase 4)                |
| `viewer@kairan.test`                                            | A viewer in Sales                                                  |
| `writer@kairan.test`, `trainer@kairan.test`, `lead@kairan.test` | Editors in HR who wrote most of the changes in the demo            |

1. **Reopen a line.** Sign in as `fay@kairan.test` and open **Visitor sign-in**. Its second step was changed in a
   December, through a round its approvers answered. Tap the "Why?" link of the step: its record opens beside
   the text (from the bottom on a phone), as wide as the Activity panel, whose edge widens both. Who changed it,
   when and why come first. Press "Ask to reopen", give new words (keep the step's number) and your reason. The change waits
   for the approvers, and your ask joins the line's record.
2. **An owner's sign-off.** Sign in as `approver@kairan.test` and open **Equipment loans**. Sign-off is on, and one change the
   approvers agreed to waits for you as the owner. The "Owner and sign-off" link in the Pending area opens the owner
   page, `/documents/<id>/owner`: anyone who reads the document sees who owns it, but only `demo@kairan.test` (the
   team owner) or the person who made the document can name an owner or switch sign-off on or off. On the document page,
   Approve and Reject answer the waiting change; Override makes a change official over objections, with a reason
   everyone sees. Another change was sent back by an objection.
3. **Steps that are asked about.** Sign in as `demo@kairan.test` and open **Board meeting notes** or **Visitor sign-in**,
   then its Fresh page, `/documents/<id>/fresh`. Its steps are older than their time, and you were asked about
   them (on **Visitor sign-in**, the step that was changed is asked of `writer@kairan.test`, who wrote it). Confirm the ones that are still right, with a note, and the line's record says so.
4. **A draft that knows what moved.** Sign in as `editor@kairan.test` and open **Parking** for editing. The draft
   was started before the writer's change to the second step became official. The "since you started" list says what
   moved, and "Use my draft on the new version" asks for a choice on the step both changed.

The demo's pieces are made through the same services as anything else, at earlier times, and added once: starting
the dev server again adds nothing. Migrations `0017` and `0018` (owners and upkeep: owners, sign-off, freshness windows, asks and
review times; and drafts that keep their starting point) are applied on start, as every migration is. Delete `.pglite/` to start again.

## Try Phase 3 on your computer

Phase 3 lets a person's AI assistant work in Kairan with a key of their own, and tells people about what
needs them as it happens. Everything below runs on this computer, with nothing to pay for in Kairan (Claude Code itself needs an
Anthropic sign-in or plan).

1. Run `pnpm dev` in `app/` and sign in as `editor@kairan.test` with `demo-password`.
2. **Make a key.** Open Account, then "Keys for your AI assistant", give the key a name such as "Claude Code
   on my laptop", type your password (`demo-password`) and press "Make a key". It is shown once: copy it.
   Everyone on the team sees the key's name in History next to each change or answer it sent, and only you see
   the words you gave it.
3. **Connect Claude Code.** The page `/account/claude-code` (linked under the keys) has the commands, with this
   computer's own address filled in. In short, in the folder you want it in (the default setting registers Kairan for that folder only), in Git Bash or a Mac or Linux terminal:

   ```sh
   read -rs KAIRAN_TOKEN        # paste the key, press Enter
   claude mcp add --transport http kairan http://localhost:5173/mcp --header "Authorization: Bearer $KAIRAN_TOKEN"
   unset KAIRAN_TOKEN KAIRAN_LIVE_TOKEN
   ```

   Ask Claude Code to list your Kairan documents, read one, draft a change and send it in. Kairan tells it to
   answer a change or a clash only when you say so, and to pass on your own words, which are kept with the
   answer for you to check. That is an instruction to the assistant, not something Kairan can enforce.

4. **See live notices.** Sign in as `writer@kairan.test` in a private window, open **Day one handover**
   and send in a change; with the first window open on the Dashboard, the notice shows within a couple of
   seconds without reloading, at the top if it needs your answer. The rest are one row a document, and the
   chart above them shows how much the team did on your documents each day; a bar names the documents under
   a pointer. To have Claude Code say it as well, make a
   second key and follow step 3 of the help page (the live helper, `tools/kairan-channel/README.md`). Which
   notices come straight away, which wait for a daily summary and which are emailed is set on its own page,
   `/account/notices`: Account, "How notices reach you", whose row counts the choices at a glance.
5. **See the email.** Nothing is sent from a computer. Open `/dev/outbox`: it lists the emails Kairan would
   have sent, and "Run it as if later" moves the clock 16 minutes, which is when a notice nobody picked up
   becomes an email. The page does not exist on the published site.

**Not live yet**

- **Live notices on the published site.** The code is there but off: it waits for the one-day test of
  Supabase's live service and for the owner's choice of signing key. Until then a published page shows new
  notices only when the person opens another page or reloads, and the live helper is offered only on your own
  computer for now.
- **Real email.** The service is Resend (ADR-0043). Published, Kairan sends no email until its key and a sending
  address at a verified domain are set (`EMAIL_API_KEY` and `EMAIL_FROM`); Kairan has no domain yet.
- **The Claude app** (phone and desktop). It needs the site published, or a tunnel to this computer, and
  the owner's yes. It cannot give each person a key of their own: that needs sign-in through OAuth, a later epic.

The scripted proof that an assistant gets the same result as the pages is
`src/lib/server/mcp/parity.test.ts`; the scripted run through a real server is `tests/agent-tools.e2e.ts`.

## Where things are

| Folder                                        | Holds                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| `src/routes/`                                 | Pages, and `/health`                                                       |
| `src/lib/documents/`                          | Rules: pure functions, no database and no clock                            |
| `src/lib/server/db/`                          | Tables, connections, and `record()`, the only way state changes            |
| `src/lib/server/documents/`                   | What can be done with a document                                           |
| `src/lib/server/rounds/`, `lib/rounds.ts`     | Agreeing to a change before it counts, and the rules of it                 |
| `src/lib/server/freshness/`                   | Asking about steps that got old, and confirming them                       |
| `src/lib/server/jobs/`, `netlify/functions/`  | The scheduled job and the background job                                   |
| `src/lib/server/mediator/`, `evals/mediator/` | The clash checker, and the set that scores it                              |
| `src/lib/server/checks/`, `findings/`         | The waiting line and its worker, and what the checker found                |
| `src/lib/server/backup/`                      | The full copy of a team, and its restore                                   |
| `src/lib/server/agents/`, `mcp/`              | Keys, and the tools an assistant calls at `/mcp`                           |
| `src/lib/server/notices/`, `live/`, `email/`  | Notices, live signals, the outbox and the emails                           |
| `tools/kairan-channel/`                       | The live helper for Claude Code                                            |
| `src/lib/clashes.ts`                          | Rules for clashes the checker finds: pure functions                        |
| `drizzle/`                                    | Migrations. Change `schema.ts`, run `pnpm db:generate`, read what it wrote |

The record (`kairan.event`) can only be added to. A trigger in the database refuses to change, delete or
empty an entry, whoever asks (ADR-0005). The table's owner could turn that trigger off, so the published app does
not connect as the owner: it connects as a login in the `kairan_app` role (migration 0024, ADR-0050), which adds
to the record and reads it, and cannot change an entry, turn the trigger off or alter a table. On a computer, the
database inside the process has one user, who owns everything.

## The live site

The database exists: the Supabase project `kairan`, in us-east-2, with the tables in a `kairan`
schema that Supabase's public data API cannot reach. Its addresses and password are in
`.env.supabase`, a private file git ignores, and only commands that name it use it. `pnpm dev` and the
tests keep using the database inside the process. From `app/`:

```sh
node --env-file=.env.supabase scripts/migrate.ts   # bring Supabase up to date
node --env-file=.env.supabase scripts/seed.ts      # add the example SOP, once
```

The site is not published yet. When it is: Netlify builds the `deploy` branch with Base directory `app`, using
`netlify.toml`. The settings it needs are listed in `.env.example`. The build runs first and the
migrations second, so if either fails the old version stays up. `pnpm db:seed` adds the example once.

Build on Netlify, not on Windows: pnpm's links on Windows point at folders on this computer.

### Going live: the app's own database login (ADR-0050)

Migrations run as the database's owner, through `DATABASE_MIGRATION_URL`. The running site must not: it uses
`DATABASE_URL`, with a login that is a member of `kairan_app` and owns nothing. Once, before the site goes live,
with the owner:

1. Run the migrations (above). Migration 0024 makes the `kairan_app` role, with no login.
2. In Supabase's SQL editor, as `postgres`, make the site's login, with a new long password kept only in
   Netlify's settings: `create role kairan_web login password '…' in role kairan_app;`
3. Check that `postgres` owns every table:
   `select tablename, tableowner from pg_tables where schemaname = 'kairan';` lists no other owner.
4. Set `DATABASE_URL` in Netlify to the transaction pooler's address with the user `kairan_web.<project ref>`
   and that password. `DATABASE_MIGRATION_URL` keeps the session pooler's address as `postgres`.
5. Open `/health`: it answers when the database does.

`/health` says whether the database answers and when each background job last finished.
