---
title: ADR-0004 One SOP Step Is One Section
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: superseded
decision: A section is one step or one heading
supersedes:
superseded_by: ADR-0014 Documents Are Markdown Files
---

> [!warning] Superseded on 2026-12-15
> Replaced by [[ADR-0014 Documents Are Markdown Files]]: a section is now one top-level Markdown
> block, and an SOP step is a list item.

# ADR-0004 One SOP Step Is One Section

## Context

The spec's data model splits a document into sections, "one addressable part", and its decision record
is per line. v1 holds one document type, the SOP, which is a list of steps.

## Options

| Option | Pros | Cons |
|---|---|---|
| A section is one step | The record, clashes, drafts and freshness all attach to the same small thing; no text diffing to find "the line" | Long prose does not fit |
| A section is a heading with rich text under it | Fits any document | Every line needs its own identity inside moving text, which is the hardest part of an editor |

## Decision

A section is one row: a step or a heading, with plain text and a position. Changes are one of edit,
add, remove or move.

## Consequences

- "Select any line" is "select a section", and history is exact.
- The editor stays small: no rich text library.
- [[More Document Types]] will need a new answer for long prose. That is the cost, accepted for v1.

## Related

- Epics: [[SOP Editor With Drafts]], [[Decision Record Beside The Document]]
