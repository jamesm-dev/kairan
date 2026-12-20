---
title: ADR-0039 A Full Copy Of A Team And Its Restore
created: 2026-12-20
updated: 2026-12-20
tags: [adr, decision, knowing-why]
status: accepted
decision: The team owner downloads one signed zip of the team's documents and whole record, built from a written list of columns, without passwords, keys, drafts or anyone's private words; a command run by whoever runs Kairan restores it into a database nobody uses yet, checked file by file, and prints a one-time link for the team owner to sign in again
supersedes:
superseded_by:
---

# ADR-0039 A Full Copy Of A Team And Its Restore

## Context

[[Safe To Rely On]] asks that "an Admin downloads a full copy of the organization's documents and record, and a
restore from it is tested", and Phase 5's first exit criterion says "restoring it into an empty database gives
the same documents and record". Its approach: "The free database plan has no automatic backups, so the download
is the backup until the plan changes."

What exists: the team download ([[Downloads And Obsidian Vaults]]) is a zip of official text as Markdown, for
reading in Obsidian. It holds no record, no archived documents and no settings, and each member gets only what
they can read. Nothing reads it back. Every change is written by `record()` with its entry
([[ADR-0005 One Event Log With Current-State Tables]]), so the record and the tables beside it are the whole
state of a team. Kairan's team owner stands for "an Admin" ([[ADR-0021 Password Changes Account Deletion And The Team Key]]).

On 2026-12-18 and 2026-12-19 the owner asked Claude to build the whole app, testable on a computer, and on
2026-12-20 to go on to Phase 5. The rules below fill what the epic leaves open. The owner can overturn any of them.

## Options

What the copy is:

| Option | Pros | Cons |
|---|---|---|
| One zip: a manifest and one file per table, each row as the database holds it | Restores exactly; one team at a time; readable with any text tool | Kairan's own format, read back only by Kairan |
| A Postgres dump | A standard tool reads it | Needs database access the team owner never has; holds every team, not one |
| The Obsidian vault with the record added | One download for reading and for keeping | Text rewritten for Obsidian cannot be put back exactly |

Who restores, and where:

| Option | Pros | Cons |
|---|---|---|
| A command, run by whoever runs Kairan, into a database nobody uses yet | Nothing already there can be overwritten or mixed; ids stay as they were | Needs someone at a computer with the database address |
| A page where the team owner restores into the live site | No one else needed | Ids would clash with other teams'; a wrong file could overwrite a team |

## Decision

Decided by Claude while building Phase 5 on 2026-12-20, under the owner's instruction to build the whole app.
The owner can overturn any of it. Revised the same day after a security review.

1. **Only the team owner downloads the full copy**, on the website and signed in: a form on the Team pages that
   asks for their password again, as deleting an account does ([[ADR-0021 Password Changes Account Deletion And The Team Key]]). Never through an
   assistant's key or tool: a personal key cannot pull a copy of the whole team. Each download is one entry in
   the record, with the counts it held, never its content.
2. **The copy is one signed zip**: `manifest.json` and one `<table>.jsonl` per table, one row per line in key
   order, with each value as the database holds it (times in ISO form, large numbers as text). The manifest names
   the format version, the last migration the database had, the team, the moment, and each file's row count and
   SHA-256. It is signed (HMAC-SHA-256, compared in constant time) with a key the server holds and the database
   does not, derived under its own label from `TEAM_KEY_SECRET`, which already lives only in the site's settings
   ([[ADR-0021 Password Changes Account Deletion And The Team Key]] rule 6), and never the key that locks team
   keys. Without that secret the page says a full copy is not switched on yet, as the team key's section does.
   The download is sent with `Cache-Control: no-store`.
3. **It is built from a written list of tables and columns.** The list names every column that is copied and
   every table and column that is left out, and a test fails when the database gains one that is in neither, so a
   private column added later is never copied by default. For the record, the list goes by entry type: for each
   type, which of its words (`before`, `after`, `reason`, `evidence`) are copied, and a test fails on an entry
   type in neither list, so a private kind of entry added later is never copied by default either. What is copied
   is the team's documents and record: the team, its roles and departments, its members past and present (their
   label, role and dates, and for their accounts the id, email and when made), every document including archived
   ones, their sections, every entry of the team's record, changes with their steps and answers, what the clash
   checker found, the combined versions offered in a clash and the wording passes offered after a round (both
   seen by everyone who can edit the document), freshness asks, shares, and each check's usage.
4. **It leaves out what is secret or private**: password hashes, sessions, recovery codes, assistants' keys,
   invite and reset links, the sealed team key, attempt counters, people's drafts, each person's notices and
   emails, and two kinds of words only one person sees:
   - the words a person gave their assistant before it acted for them
     ([[ADR-0034 Assistants Work Through Personal Keys]] rule 3): the copy writes that column empty on every entry;
   - wording suggestions, which belong to one person: a waiting change's to its author, an official line's to its
     last editor. Their rows are left out, and so are their words in the record: the copy writes `before` and
     `after` empty on every `suggestion.offered` and `suggestion.taken` entry. No page shows those words to anyone
     else; the entries themselves stay, so History and the line record read the same.

   After a restore nobody has a password. Each account gets the same empty password a deleted account has, which
   sign-in always refuses, taking as long as it does for a wrong password, never a made-up one; each member comes
   back in through a one-time link
   ([[ADR-0041 Access Reset Links]]), and the team owner adds the team key again.
5. **Restoring is a command, not a page**: `pnpm restore <file>` in `app/`, run by whoever runs Kairan, against
   `DATABASE_URL` with the app's own connection settings (encrypted when published), and with `TEAM_KEY_SECRET`
   from the environment, never from a command-line value that would stay in the shell's history. Its messages
   never print either. Nothing in the website imports it. It reads the whole file first and checks the signature, the format version, every file's count and
   SHA-256, that every row belongs to the copy's team, and that the database is at the migration the copy was made
   at. It refuses if the team or any id in the copy is already in the database; an account already there with the
   same id and email (a person restored with another team) is kept as it is. It then writes every row in one
   transaction with its original ids and times, and moves each counter past the highest id. `--check` does all of
   the checking and writes nothing.
6. **The restore is the one writer besides `record()`.** It copies a record that `record()` already wrote and
   makes no new state, so the copy writes no entry of its own. It never switches off the record's refusal of edits
   and deletes, or any check of the database: it only adds rows. Then it makes the team owner's reset link, a new
   action recorded like any other reset link, and prints it once on the screen, never into a log or a file.
7. **Several teams' copies go back into a database nobody uses yet.** Their ids all come from one database, so
   they do not collide with each other, but a site that has started writing again can have used an id a later
   copy needs. Every team is restored before the site opens again.
8. **The copy is built in memory and has a size limit**, the most one published request can return. Above it
   the page says so and nothing is half downloaded.
9. **It is proven by a test**: a team made through the services is downloaded, restored into a fresh database,
   and every table in the file compares equal row for row, except the columns left out, as do the documents'
   official text and History as their pages show them. A unique phrase put in a wording suggestion of each kind
   and in an assistant's words appears nowhere in the zip. Tests also show that an edited file, a wrong signature
   and a database that already holds the team are refused, and that nothing is written then.

## As built

Built in Phase 5 on its branch, 2026-12-20 (ac82722, 56f2408 and 62d3d42). Details the build settled within the rules above:

- The copy is one zip: a manifest and one file for each table, each counted and hashed, signed with a key drawn from
  `TEAM_KEY_SECRET` under a label of its own, never the team key's lock. Without that secret the page says the copy
  is not switched on. On a computer, a secret kept next to the local data stands in, as it does for the team key.
- What is copied comes from one written list (`backup/columns.ts`): every table and column is copied or left out on
  purpose, and a test fails when the database gains one that is in neither, or a kind of record entry the list does
  not know. Suggestions are copied only for the kinds the list names, so a new kind stays out until it is decided.
- The copy is built in memory, each table measured before it is read, within what one published request can return.
  Above that the page says so, nothing is half sent and nothing is recorded. A copy adds one record entry with counts
  only, and tells nobody.
- The restore is `pnpm restore`, with its database address and secret in the git-ignored `app/.env.restore`, never
  on the command line. `--check` reads and tries everything and writes nothing. It refuses a wrong signature, an
  edited file, another format or migration, a file or table bigger than it should be, rows of another team, a
  database that already holds the team or any id of the copy, and an address that is not a database, and writes
  nothing then. With no `TEAM_KEY_SECRET` it refuses at once.
- Everyone comes back with an empty password, which sign-in refuses outright. The command prints the team owner's
  one-time link once ([[ADR-0041 Access Reset Links]] rule 5), and `--link <team id>` makes it again. The team owner
  adds the team key again.
- After the security review ([[ADR-0042 The Phase 5 Security Review]]), in 443ae7d: one copy per team every 10 minutes and ten a day, counted before
  any table is read, each refusal with its own words; the size estimate counts what is written.

## Consequences

- A team can keep its own copy before the database plan has backups, and the owner has a tested way back from
  a lost database.
- The file holds every member's email and the whole record. The page says to keep it as carefully as the site.
- The signature proves the copy came unchanged from a site with the same secret, so whoever holds the file cannot
  edit the record and have it restored. It also means a copy is restored only where `TEAM_KEY_SECRET` is the
  same: losing that secret loses the copies, as it already loses the team keys.
- A restore needs a database nobody uses yet and someone who runs Kairan, so it is for a lost database, not for
  undoing a change: the record already keeps every earlier version. A team whose copy comes back after the site
  reopens cannot be restored by this command.
- A past member who is now in another team comes back with an account but no way in until their current team is
  restored too and its owner makes them a link.
- Drafts, notices, private wording suggestions and the words people gave their assistants do not survive a lost
  database. They are private to one person, and notices are rebuilt by what happens next.
- Revisit when the database plan keeps its own backups, when a team outgrows the size limit, or if teams ask to
  restore one document rather than all.

## Related

- Builds on: [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0021 Password Changes Account Deletion And The Team Key]] · [[ADR-0034 Assistants Work Through Personal Keys]]
- Companions: [[ADR-0040 Check Costs The Monthly Cap And The Team Key]] · [[ADR-0041 Access Reset Links]] · [[ADR-0042 The Phase 5 Security Review]]
- Epic: [[Safe To Rely On]]
