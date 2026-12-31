---
title: Downloads And Obsidian Vaults
created: 2026-12-15
updated: 2026-12-19
tags: [epic, files]
status: done
theme: Owning The Files
phase: 1
sources: [Downloads In Any Format, Linked Documents]
---

# Downloads And Obsidian Vaults

## Outcome

Anyone downloads a document they can read as Markdown, HTML, PDF or Word, and downloads a department
or the whole team as a zip that opens as an Obsidian vault whose graph shows how the documents link.

## Acceptance criteria

- [x] Any document downloads as its `.md` file: the official text, Obsidian frontmatter (title, departments, tags, updated, a link back), links written with current titles, and a file name every system accepts — verified by download.test.ts (the official text under its frontmatter, links with current titles, a file name every system takes), frontmatter.test.ts, names.test.ts and access.e2e.ts, a92cb2e, 2026-12-17 (3 pts) ^tsk-2cc8cc
- [x] Titles are unique within a team, ignoring case, so links and file names never collide — verified by editor.test.ts (a title is taken in the team whatever the case) and markdown-migration.test.ts (clashing titles renamed), 06ad430, 2026-12-16 (1 pt) ^tsk-6f5026
- [x] Any document downloads as a self-contained, styled HTML page — verified by download.test.ts (one page with its styles and fonts inside, no script, nothing loaded from outside) and access.e2e.ts, a92cb2e, 2026-12-17 (2 pts) ^tsk-190dee
- [x] Any document downloads as a PDF, built on the server without a browser — verified by download.test.ts (real PDF bytes with their fonts, built by pdfmake on the server), a92cb2e, 2026-12-17 (3 pts) ^tsk-ce66e5
- [x] Downloading as HTML or PDF always asks whether to keep Kairan's style or give the Markdown as written, in a plain look — verified by downloads.e2e.ts (the Kairan style switch, off for Markdown) and download.test.ts (the plain look in HTML and PDF), a92cb2e, 2026-12-17 (2 pts) ^tsk-532b65
- [x] Any document downloads as a Word file — verified by download.test.ts (a Word file with its styles, numbering and links) and downloads.e2e.ts, a92cb2e, 2026-12-17 (3 pts) ^tsk-cae17b
- [x] A person downloads a department, or the whole team, as a zip of folders that opens as an Obsidian vault, holding only the documents they can read — verified by vault.test.ts (only documents the person reads, no archived one or draft, folders, limits) and vault.e2e.ts (team and department zips, with and without scripts), 03632db, 2026-12-19 (5 pts) ^tsk-873a32
- [x] Renaming a document keeps every link to it working: links are tracked by document, and pages and downloads write the current title — verified by owner.test.ts (after two renames the page and the .md download write the current title; old titles stay taken), links.test.ts and owner-edit.e2e.ts, 0adee73 and 1cf7513, 2026-12-17 (3 pts) ^tsk-e13324
- [x] A test unpacks a downloaded vault and checks every link resolves to exactly one file, names are unique, and the frontmatter parses — verified by vault.test.ts (unpacks each zip: every link resolves to one file, names are unique, the frontmatter parses), 03632db, 2026-12-19 (2 pts) ^tsk-f4ed1c

## Approach

One Markdown parser, shared with the page and the editor's preview, feeds every format. HTML reuses
the page's renderer with the styles of the look the person picked inlined; PDF and Word are built in a server function by
JavaScript libraries, chosen and version-checked when built. The zip is assembled in memory. Rules in
[[ADR-0014 Documents Are Markdown Files]]; who may read what, in
[[ADR-0013 Roles Are Sets Of Permissions]].

A team's zip holds at most 2,000 documents, 16 MiB of text and 4 MiB once zipped (2026-12-19): anything bigger is refused with words saying to download one department at a time, so an answer never outgrows what a Netlify function can send. It brings any round that is due up to date first, as a single download does.

## Dependencies

- Blocked by: [[SOP Editor With Drafts]] (Markdown sections and links), [[Departments And Document Sharing]] (folders)

> [!warning] Risks
> - A download that skips the access check leaks documents. Downloads go through the same access
>   function as pages, and the route-by-route test covers them.
> - PDF and Word look cheap. Early sign: the demo SOP needs fixing by hand after download.
> - A large team's zip outgrows a function's time or memory. Early sign: the 100-document test is slow.

## Related

- Theme: [[Owning The Files]]
- From: [[Downloads In Any Format]] · [[Linked Documents]]
- Decision: [[ADR-0014 Documents Are Markdown Files]] · [[ADR-0015 One House Style For Documents]]
- Phase: 1, in [[ROADMAP]]
