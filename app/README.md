# Kairan, the app

A shared team document where an AI mediator catches contradictions, the people involved settle them,
and every line keeps the reason it says what it says.

Phases 0 to 3 are built: accounts and teams, editing with approval rounds, the clash checker and settling
what it finds, History, and assistants that work through a personal key with live notices. Phase 4 (owners and
upkeep) and Phase 5 come next. Everything runs on your own computer, as below.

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
  ADR-0031 has the whole table. Teams' own saved keys stay unused until a model passes the clash test.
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

## Try Phase 3 on your computer

Phase 3 lets a person's AI assistant work in Kairan with a key of their own, and tells people about what
needs them as it happens. Everything below runs on this computer, with nothing to pay for in Kairan (Claude Code itself needs an
Anthropic sign-in or plan).

1. Run `pnpm dev` in `app/` and sign in as `editor@kairan.test` with `demo-password`.
2. **Make a key.** Open Account, then "Keys for your AI assistant", give the key a name such as "Claude Code
   on my laptop" and press "Make a key". It is shown once: copy it. Everyone on the team sees the key's name in
   History next to each change or answer it sent, and only you see the words you gave it.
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
   seconds without reloading, at the top if it needs your answer. To have Claude Code say it as well, make a
   second key and follow step 3 of the help page (the live helper, `tools/kairan-channel/README.md`). Which
   notices come straight away, which wait for a daily summary and which are emailed is set under Account,
   "Notices".
5. **See the email.** Nothing is sent from a computer. Open `/dev/outbox`: it lists the emails Kairan would
   have sent, and "Run it as if later" moves the clock 16 minutes, which is when a notice nobody picked up
   becomes an email. The page does not exist on the published site.

**Not live yet**

- **Live notices on the published site.** The code is there but off: it waits for the one-day test of
  Supabase's live service and for the owner's choice of signing key. Until then a published page shows new
  notices only when the person opens another page or reloads, and the live helper is offered only on your own
  computer for now.
- **Real email.** Published, Kairan sends no email until an email service is chosen and its address list is
  confirmed (`EMAIL_API_KEY` and `EMAIL_FROM` stay empty).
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
| `src/lib/server/jobs/`, `netlify/functions/`  | The scheduled job and the background job                                   |
| `src/lib/server/mediator/`, `evals/mediator/` | The clash checker, and the set that scores it                              |
| `src/lib/server/checks/`, `findings/`         | The waiting line and its worker, and what the checker found                |
| `src/lib/server/agents/`, `mcp/`              | Keys, and the tools an assistant calls at `/mcp`                           |
| `src/lib/server/notices/`, `live/`, `email/`  | Notices, live signals, the outbox and the emails                           |
| `tools/kairan-channel/`                       | The live helper for Claude Code                                            |
| `src/lib/clashes.ts`                          | Rules for clashes the checker finds: pure functions                        |
| `drizzle/`                                    | Migrations. Change `schema.ts`, run `pnpm db:generate`, read what it wrote |

The record (`kairan.event`) can only be added to. The database itself refuses to change or delete an
entry, for everyone.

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

`/health` says whether the database answers and when each background job last finished.
