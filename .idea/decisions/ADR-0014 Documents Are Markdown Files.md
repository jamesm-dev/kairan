---
title: ADR-0014 Documents Are Markdown Files
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision, files]
status: accepted
decision: Every document is Markdown; a section is one Markdown block
supersedes: ADR-0004 One SOP Step Is One Section
superseded_by:
---

# ADR-0014 Documents Are Markdown Files

## Context

[[ADR-0004 One SOP Step Is One Section]] made every section one plain-text step or heading, and
rejected richer text because each line would need an identity inside moving text. On 2026-12-15 the
owner asked for Markdown as the backbone of every document: edited as plain Markdown (no drag-and-drop
or block editor), downloaded as `.md`, HTML, PDF or Word, compatible with Obsidian, linking to other
documents, and downloadable per department or team as a zip that opens as an Obsidian vault.

## Options

| Option | Pros | Cons |
|---|---|---|
| One Markdown text per document | The file is the record; nothing to split | Lines lose their identity; the per-line record, rounds and clashes all need one |
| Sections are Markdown blocks, edited as one Markdown text | Line identity kept; the file is exact; editing feels like any Markdown editor | On submit Kairan must match the draft's blocks to the official ones; a move can read as remove and add |
| Sections are Markdown blocks, edited one block at a time | Exact identity, no matching | Not like editing a file, which is what the owner asked for |

## Decision

Sections are Markdown blocks, and a document is edited as one Markdown text. The owner's choices,
2026-12-15:

1. Every document is Markdown. Its `.md` download is the official text. HTML, PDF and Word are made
   from the same Markdown.
2. Editing is plain Markdown with a preview. No drag-and-drop or block editor.
3. Files are Obsidian-compatible: YAML frontmatter, `[[links]]` between documents, file names Obsidian
   and every operating system accept.
4. A department, or the whole team, downloads as a zip of folders that opens as an Obsidian vault,
   with links that resolve, so its graph view shows them.

Filled in by Claude, confirmed by the owner on 2026-12-15:

5. **A section is one top-level Markdown block**: a heading, a paragraph, a list item with anything
   nested under it, a table, a code block, a quote or a callout. The document is its sections in
   order, separated by blank lines. An SOP step is a list item.
6. **A draft is the whole document's Markdown.** On submit Kairan matches its blocks to the version
   the draft started from and turns the differences into edit, add, remove and move changes. The
   person sees those changes before submitting, so a wrong match is caught by a person.
7. **Links** are `[[Title]]` or `[[Title|shown text]]`, resolved within the team and tracked by
   document. A rename changes how a link is written on every page and in every download, but never
   another document's agreed text. A link to a document the reader cannot read shows as plain text.
8. **Titles are unique within a team**, ignoring case, so links and file names never collide.
9. **Rendering is safe.** Raw HTML is shown as text, only web, email and internal links work, and
   images are shown as links (no image hosting in v1). Obsidian callouts, checkboxes and links display.
10. **Kairan writes the frontmatter** on download (title, departments, tags, updated, a link back).
    People edit the body only.
11. **Downloads hold official text only**, never drafts or open changes, and only documents the person
    can read (`doc:read`, [[ADR-0013 Roles Are Sets Of Permissions]]).
12. **Zip folders:** a team zip has a folder per department. Documents in no department sit at the top
    level, and a document in several departments sits in a `Shared` folder. Every file lists its
    departments in its frontmatter and as `department/<name>` tags, which Obsidian's graph can colour.
13. **PDF and Word are built on the server by JavaScript libraries**, from the same parsed Markdown,
    not by a headless browser, which is too large and slow for a Netlify function. The libraries and
    versions are chosen and checked when this is built, and recorded in [[SPECS]].

## Consequences

- One Markdown parser feeds the page, the preview and every download, so they cannot disagree.
- Matching blocks on submit is the riskiest new code in the editor, tested by a table of cases.
- The walking skeleton's `heading` and `step` sections become Markdown blocks in a migration.
- Any Markdown document now fits, which narrows [[More Document Types]]; v1 still aims at SOPs.
- The mediator reads Markdown source, and its quotes must still match it word for word.
- Until [[Approval Rounds]] is built, a submission becomes official at once, as on a one-person
  document ([[ADR-0006 Rules The Spec Leaves Open]], rule 3), with its reason recorded.
- Revisit if testers cannot edit Markdown, or if matching misreads changes often.

## Related

- Replaces: [[ADR-0004 One SOP Step Is One Section]]
- Epics: [[SOP Editor With Drafts]], [[Downloads And Obsidian Vaults]], [[Decision Record Beside The Document]]
- Ideas: [[Markdown As The Backbone]], [[Linked Documents]], [[Downloads In Any Format]]
