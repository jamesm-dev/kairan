# Kairan

**One doc. Everyone's input. A record of why.**

A shared team document where an AI mediator catches contradictions, helps the people involved settle
them, and records why every line says what it says. People decide; the agent never does.

The name is 回覧 (*kairan*), after the board Japanese neighbours pass from house to house.

## Where it stands

Phase 0 of 6: the foundations. One example procedure is read from a real database, with the checks,
the background jobs and the clash checker's test set in place. It is not on the internet yet.
[The roadmap](.idea/ROADMAP.md) says what each phase adds.

## Run it

You need [Node.js](https://nodejs.org) 24 or newer, and nothing else.

```sh
cd app
corepack enable
pnpm install
pnpm dev
```

[app/README.md](app/README.md) has the rest: the checks, the clash checker, and where things are.

## What is in this folder

| Folder | Holds |
|---|---|
| [`app/`](app/) | Kairan itself |
| [`.idea/`](.idea/) | The plan: [spec](.idea/SPECS.md), [roadmap](.idea/ROADMAP.md), and [why each choice was made](.idea/decisions/) |
| [`.management/`](.management/) | How it is going: [board](.management/BOARD.md), [progress](.management/PROGRESS.md), [what is stuck](.management/BLOCKERS.md) |
| [`.claude/`](.claude/) | The workflow that builds it, [tateru](https://github.com/jamesm-dev/tateru.dev) |
