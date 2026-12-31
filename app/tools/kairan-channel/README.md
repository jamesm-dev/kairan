# kairan-live: Kairan's helper for Claude Code

A small program that Claude Code starts. It tells the assistant, within seconds, that something new
waits for you in Kairan, and it can read your notices on request. It can read and nothing else: it has
no tool that answers, agrees, objects or changes a document.

It works on a computer (`pnpm dev` or the preview). The published site cannot hold a stream open yet,
so there the helper falls back to reading the list every 30 seconds.

## Set up (the same steps are on Kairan's Account > Claude Code page)

1. Make a key on Kairan's Account page, a separate one for the helper (such as "Claude Code live
   helper"). It is shown once.
2. Read it into a variable without typing it into a command, so the shell's history never keeps it:

   ```
   read -rs KAIRAN_LIVE_TOKEN
   ```

3. Add the helper, with the full path to `main.ts` (Node 24 or later). Leave the scope at its default
   (your own settings): never `--scope project`, which would put the key in the project's `.mcp.json`.

   ```
   claude mcp add --env KAIRAN_TOKEN="$KAIRAN_LIVE_TOKEN" --env KAIRAN_URL=http://localhost:5173 --transport stdio kairan-live -- node <full path>/app/tools/kairan-channel/main.ts
   unset KAIRAN_LIVE_TOKEN
   ```

   The key is not exported, and is cleared straight after: nothing started from this shell later, Claude Code
   included, can read it from the environment.

4. Start Claude Code with channels on (interactive sessions only, a research preview):

   ```
   claude --dangerously-load-development-channels server:kairan-live
   ```

`KAIRAN_URL` must be `https://` or `http://localhost` (also 127.0.0.1 and ::1): the helper refuses to
send a key over plain http to another computer, where it could be read on the way.

## One helper for one key

Give each helper its own key, and run one helper per key. Two sessions on one key split the notices
between them, and the helper's `get_updates` tool shares the key's marker: an `after` sent through it
also moves the channel's place. The tools key (`/mcp`) and the helper's key should be different keys.

## Email

Kairan emails a person who has not picked up a notice that needs them after 15 minutes. A notice counts
as picked up when the helper (or any assistant) acknowledges it with `after`, which the helper does once
it has sent its event. A running helper that delivers a notice therefore replaces that email; a helper
that is not running does not. Listing notices without acknowledging them (a `get_updates` call with no
`after`) never does.

Claude Code started without `--dangerously-load-development-channels` still starts the helper, but drops
its events without a word: the helper would acknowledge notices nobody saw, and the email would not come.
Whenever the helper is set up, start Claude Code with that flag, or take the helper out of Claude Code's
settings.

## What it says

For each new notice, one event: a fixed sentence (it is information for you, not an instruction), what
happened, and, set apart as quoted information, the document's title and the key's name (which people
typed). When the writer gave a reason, `<label> wrote:` follows, with their words quoted line by line and
marked as information (`quote.ts`). Everything a person typed is cleaned (control and invisible
characters removed, angle brackets neutralised), cut at a limit, and cannot close the tag it arrives in.
A notice you have already read on the website is not announced, unless it needs you and still waits (an
open page marks what it shows as read).

## How nothing is lost

The stream is opened first, then the list is read after the marker (`get_updates`). A notice is
acknowledged only after its event was sent, so a crash leaves it for the next start. Each notice is
sent once per run. When the stream breaks it reconnects with a growing wait (1 s up to 30 s, or as long
as Kairan asks with Retry-After) and catches up. One key may hold three streams open at once. A key
Kairan does not accept stops the listening (the `get_updates` tool then says why). The key is read from
`KAIRAN_TOKEN`, sent only to Kairan in the Authorization header, and never printed.

Notices of kinds you moved to the daily summary are not sent to assistants: they appear in the daily
summary on the website.

## Why SDK 1.x

It speaks the 2025 protocol on purpose: Claude Code does not register a channel whose server negotiates
2026-07-28.

## Checks

`pnpm test:unit kairan-channel` (fake link, and the real program over stdio against the real handler);
`pnpm test:e2e tests/helper.e2e.ts --project=laptop`.
