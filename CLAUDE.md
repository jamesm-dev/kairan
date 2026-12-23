# CLAUDE.md

Project-wide instructions for Claude Code in this repository.

## Start with your own copy — before anything else

Whoever opened this folder cloned tateru to **build their own app with it**, here. A fresh clone is
still tateru's copy: tateru's git history, linked to tateru on GitHub, named after tateru. When the
hooks report `[fresh start needed]`, that comes first — before any command, plan or question:

1. Say in plain words what is about to happen: the folder becomes their project, with a new
   history of its own; every file stays. Ask what the project is called.
2. Run `bash .claude/scripts/fresh-start.sh`. If it stops because the copy already holds their own
   commits, ask before rerunning with `--keep-own-commits-lost`; if they would rather keep that
   history, keep it and carry on.
3. Last, rename the folder: `bash .claude/scripts/fresh-start.sh --rename <project-name>`, then tell
   them to reopen Claude Code there. Windows locks an open folder: pass on the steps it prints.

Skip it only if they are contributing to tateru itself: then run `git config tateru.maintainer true`
(local, never committed), which also unlocks the last section. Never send them elsewhere to build.

## Always read `.idea/` first

`.idea/` is this project's thinking layer — the recorded intent behind the code. Before acting on
any prompt about this project, read the `.idea/` files relevant to it. A `UserPromptSubmit` hook
([.claude/hooks/idea-context.sh](.claude/hooks/idea-context.sh)) injects a snapshot of what exists
on every prompt; that snapshot is a pointer, not a substitute for reading the files.

Priority order when the prompt concerns what to build or how:
`.idea/SPECS.md` → `.idea/ROADMAP.md` → the relevant `.idea/epics/` and `.idea/notes/` → this file.
For "where does the work stand", read `.management/BOARD.md` and `.management/PROGRESS.md` instead —
but only once `/setup` has generated them. Before that they do not exist, and the roadmap is the
only answer available.

The repo is the source of truth for what exists, `.idea/` for what was intended. On conflict, ask.

Three shared contracts, all authoritative:
- [vault-contract.md](.claude/skills/shared/vault-contract.md) — the **format** of every note in
  `.idea/` and `.management/`. Obey it when writing any note.
- [quality-bar.md](.claude/skills/shared/quality-bar.md) — **what gets built**: stack and structure
  choices in `/shape` and `/setup`, and the performance budget Phase 0 measures.
- [plain-language.md](.claude/skills/shared/plain-language.md) — **how tateru talks**. The person
  using it is assumed not to be a developer: questions, plans and reports use simple words and come
  with a recommendation. `.idea/` notes are the blueprint and may stay technical.

## Hooks

Three hooks in [.claude/settings.json](.claude/settings.json) enforce the above, not memory:

| Event | Script | Does |
|---|---|---|
| `SessionStart` | [vault-preflight.sh](.claude/hooks/vault-preflight.sh) | Audits every existing note against the vault contract and names any that drifted |
| `UserPromptSubmit` | [idea-context.sh](.claude/hooks/idea-context.sh) | Injects a snapshot of `.idea/` and whether `CLAUDE.md` exists |
| `PostToolUse` | [validate-vault-note.sh](.claude/hooks/validate-vault-note.sh) | Checks any vault note — from Write, Edit, or an optional Obsidian MCP — against the vault contract, blocking with the specific violations |

No hook gates a write: `.idea/` and `.management/` are always writable with `Write` and `Edit`. What
is enforced is Obsidian-compatible Markdown. Check one note by hand with
`bash .claude/hooks/validate-vault-note.sh --check "<note>.md"`.

All three fail open and never block on their own error. Everything outside those two folders passes
through untouched. If you change the vault contract, change the validator in the same edit — a rule
that only exists in prose is not a rule.

### Kairan's security gate

Kairan's security comes first, so two more hooks in the same file keep unreviewed work out of git:

| Event | Script | Does |
|---|---|---|
| `PreToolUse` | [security-gate.mjs](.claude/hooks/security-gate.mjs) | Refuses a `git commit` until the [security-reviewer](.claude/agents/security-reviewer.md) agent, on Claude Opus 5.5, has passed exactly the staged changes, and a `git push` until it has passed every commit the push sends. Refuses `--no-verify`, `core.hooksPath` and anything touching the review records |
| `SubagentStop` | the same script | Records the reviewer's pass in `.git/kairan-security/`, only if every reply came from Opus 5.5 and its own tool calls show it read what it names |

The order: stage with `git add`; ask the security-reviewer agent to review the staged changes; fix
what it finds; then run `git commit` on its own. A commit made that way pushes with no second review;
any other unpushed commit needs one. Unlike tateru's hooks, the gate fails closed: a commit or push it
cannot judge is refused. Under it, for every commit and not only Claude's, git's `pre-commit` and
`pre-push` hooks run [secret-scan.sh](.claude/scripts/secret-scan.sh), which blocks keys, passwords,
connection strings, `.env` files and any value from a git-ignored `.env` file. `/upgrade` counts
these files as tateru's: keep them when it asks.

## Scripts

[.claude/scripts/](.claude/scripts/) holds checks nothing triggers automatically; a skill or a person
runs them by name. [dashboard-conformance.sh](.claude/scripts/dashboard-conformance.sh) checks a
built `/management` dashboard against the data contract in `.management/contract/` — strings,
measurements, and order. It needs only `bash`, `find`, `sed`, `tr` and `awk`, so it runs in any
project before any package manager exists. Exit `2` means it could not run, including "nothing built
yet". [project-log.sh](.claude/scripts/project-log.sh) is the project's commit history without
tateru's own; read commits through it. [selftest.sh](.claude/scripts/selftest.sh) checks tateru's own machinery — every hook and
script. Nothing on GitHub runs it ([ADR-0025](.idea/decisions/ADR-0025%20Checks%20Run%20Before%20Each%20Push%20Not%20On%20GitHub.md)),
so **run it after changing any hook or script**; a hook that
silently stops firing looks exactly like a project where nobody commits.

## Commands

| Command | Delegates to | Purpose | Stage |
|---|---|---|---|
| [/brainstorm](.claude/commands/brainstorm.md) | [brainstorm](.claude/skills/brainstorm/SKILL.md) | Diverge on ideas, capture them as grouped Obsidian notes | Idea |
| [/shape](.claude/commands/shape.md) | [shape](.claude/skills/shape/SKILL.md) | Turn ideas into `SPECS.md`, a phased `ROADMAP.md`, and epics | Idea |
| [/epic](.claude/commands/epic.md) | [epic](.claude/skills/epic/SKILL.md) | One epic and its tasks, mid-project. Also triages suggested epics | Development |
| [/setup](.claude/commands/setup.md) | [setup](.claude/skills/setup/SKILL.md) | Build the dev environment and the current roadmap phase | Development |
| [/work-on](.claude/commands/work-on.md) | [work-on](.claude/skills/work-on/SKILL.md) | One task with the smallest agent team: route, then build directly, solo, or in parallel slices | Development |
| [/ship](.claude/commands/ship.md) | [ship](.claude/skills/ship/SKILL.md) | Verify the readiness gates, then release | Production |
| [/maintain](.claude/commands/maintain.md) | [maintain](.claude/skills/maintain/SKILL.md) | Health-check a shipped project and fix the rot | Maintenance |
| [/upgrade](.claude/commands/upgrade.md) | [upgrade](.claude/skills/upgrade/SKILL.md) | Pull a newer tateru workflow into a cloned project, leaving its plan and code alone | Maintenance |
| [/decide](.claude/commands/decide.md) | — | Record an ADR | Any |
| [/explain](.claude/commands/explain.md) | — | List the commands, then explain one in depth (ELI5) | Any |

The [project-manager](.claude/agents/project-manager.md) agent oversees all four stages. It is an
auditor with exactly two write powers: it proposes epics at `status: suggested`, and it marks tasks
done in `board.db` from commit evidence — always with a note saying why, and never confirmed until
a person confirms it. It may not touch the plan, tick a criterion, or deploy.

`/work-on` drives a second team — `task-router`, `repo-scout`, `work-planner`, `implementer`,
`reviewer` — written stack-agnostic. They become specialists by reading `.claude/team/stack.md`,
which `/setup` generates from the verified stack
([format](.claude/skills/work-on/references/stack-profile.md)); its twin `checks.env` is what
`pre-push` runs. Never hand-write either from memory — no stack, no profile, generalist agents.

## Stack and commands

Kairan is a SvelteKit 3 app in `app/`, in TypeScript on Node 24, with Postgres through Drizzle. It runs
on Netlify with Supabase once published; on a computer or in a test, Postgres runs inside the process
(PGlite). The clash checker calls Claude. [app/README.md](app/README.md) says where things are, and
[.claude/team/stack.md](.claude/team/stack.md) has versions, idioms and pitfalls.

Every command runs from `app/`:

| Purpose | Command |
|---|---|
| install, run | `pnpm install`, `pnpm dev` |
| lint, types | `pnpm lint` (`pnpm format` fixes), `pnpm check` |
| test | `pnpm test`. One file: `pnpm test:unit <name>` · `pnpm test:e2e --project=iphone` |
| build | `pnpm build`, then `pnpm test:netlify` |
| performance budget | `pnpm perf`, or `pnpm perf <address>` |
| new migration | change `schema.ts`, then `pnpm db:generate --name <what>` |

Rules that are easy to break without noticing:

- Security comes first. Every commit and push goes through the security gate above: never around it
  with `--no-verify`, a changed `core.hooksPath`, or a command the gate cannot see.
- State changes only through `record()`, which writes the change and its event together (ADR-0005).
- Never read `app/evals/mediator/cases/holdout.json`. It judges the clash checker's instructions, and
  whoever has read it can no longer write them.
- `pnpm eval:mediator --mediator claude` costs money on the owner's key: ask first. So does a deploy, in credits.
- What exists, each with the owner's yes: the GitHub repository `jamesm-dev/kairan`, public since
  2026-12-24 (work goes into `develop` by pull request; `main` gets released phases), and the Supabase project `kairan`
  in us-east-2, migrated and seeded. Its connection details are only in `app/.env.supabase`, which git
  ignores: never print them. The Netlify site does not exist until the owner says yes.
- `.management/` always matches the code and `.idea/` (the owner, 2026-12-18: "always always updated").
  A pull request that changes `app/` or `.idea/` carries its `.management/` update: criteria ticked
  with the tests that pass at its push, the regenerated board, a CHANGELOG line. For those ticks and
  the board, this overrides `/work-on`'s "never write to `.idea/` or `.management/`"; plan changes still
  go through `/shape` or `/epic`. If it cannot (the owner merged first, or only the merge gives the
  evidence), a docs pull request refreshes the board straight after the merge, before any other work.
  After every merge, link the pull request in `board.db`. Anything else that describes Kairan changes
  in the same piece of work: README files, `.claude/team/stack.md`, and the owner's claude.ai pages
  (the spec page is public, so it shows only merged or about-to-merge plan).

## Conventions

- People use Windows, macOS and Linux. Keep scripts cross-platform; watch path separators and CRLF.
- Any command in a doc names the directory it runs in (`app/` for the app, the root for tateru).
- `.idea/` is intent; `.management/` is execution state, derived from it. Never let `.management/`
  become a second source of truth, and never edit `.idea/` from it silently.
- Never delete or overwrite a note in `.idea/`. Supersede it and link the replacement.
- Never fabricate a version number, a CLI flag, or a command's output. Verify it.
- Never invent or commit a secret. `.env.example` documents keys with empty values.
- When convenience and quality conflict in a stack or structure decision, resolve toward quality and
  state what it cost. This is a tiebreaker, not a licence to over-build — see `quality-bar.md`.

## Changing tateru itself — maintainer only

Applies only when `git config tateru.maintainer` is `true`. Everyone else is building their own
project, and none of this concerns them.

Commands stay thin: method lives in the skill and its `references/`. Release steps are in
[.claude/CHANGELOG.md](.claude/CHANGELOG.md); merging a version bump publishes the release. **When a command or skill changes, update `/explain`
and `AGENTS.md` in the same change** — `/explain` finds commands at run time, which is exactly why
this gets forgotten:

- [ ] The file sits where `/explain`'s **Stage 1** discovery list looks, and its **Scope** still fits.
- [ ] The command-to-skill table in [AGENTS.md](AGENTS.md) matches; it points at this file, never
      duplicates it.
- [ ] Run `/explain` once and read the output. On removal, confirm nothing still links to it.
