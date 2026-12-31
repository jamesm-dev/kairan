---
title: ADR-0017 Importing Files Into New Drafts
created: 2026-12-16
updated: 2026-12-16
tags: [adr, decision, files]
status: accepted
decision: Imports become private drafts of new documents; Word files, PDFs and web pages are read in the browser
supersedes:
superseded_by:
---

# ADR-0017 Importing Files Into New Drafts

## Context

On 2026-12-16 the owner asked for an import button beside "New document". A Word, PDF, Markdown or
other file a person picks becomes a new document's title and Markdown, pre-filled on the
new-document page and saved at once as a draft. They also asked for the new-document page to save
itself while a person writes, so they can leave at any time and continue later. Until now a draft
existed only for a document that already exists ([[ADR-0014 Documents Are Markdown Files]]), and a
new document lived only in the browser until it was created.

[[Import And Sync]] (parked) imagines importing from Notion, Google Docs and Confluence, with two-way
sync. This is the smallest piece of it: a file, once, one way.

## Options

Where a file is turned into Markdown:

| Option | Pros | Cons |
|---|---|---|
| On the server, in the import request | Works without script; the browser downloads nothing extra; one tested converter | Kairan parses untrusted files: needs limits and a guard against booby-trapped archives; the host caps a request near 6 MB |
| In the browser | The file never leaves the device until it is a draft; a booby-trapped file can only slow down the tab of the person who chose it | Word, PDF and web pages need script; about 2 MB of converters, loaded only when such a file is imported |

What holds a new document before it exists:

| Option | Pros | Cons |
|---|---|---|
| A private draft of a new document, saved on the server | Survives closing the browser and moving device; an import lands somewhere real | A table, and a list where a person finds their drafts |
| The browser's own storage | No server change | Lost with the browser or device; an import would need script to land in it |
| Create the document at once, empty, and draft it | Reuses drafts of existing documents | The team sees an empty document appear, with its title taken, before anyone chose who sees it |

## Decision

Word files, PDFs and web pages are read in the person's browser, and Markdown and text on the server;
held as a private draft of a new document. The owner's request, 2026-12-16, with these choices filled
in by Claude, to confirm or change. First written as "converted on the server"; changed the same day
after the security review (see *Why the browser* below).

1. **Formats:** Word (`.docx`), PDF, web pages (`.html`), Markdown and text. An old `.doc` is refused
   with "save it as .docx first". Type is judged by the file's content as well as its name.
2. **Limits:** a file up to 5 MB, under the host's request cap; the server stops reading a request at
   that size whatever its headers say. The server receives Markdown only and checks it as it checks
   typed text: the same byte and block limits, UTF-8 only, and only notes it knows (sent as codes).
   The browser's converters are linear in the size of a file, refuse HTML nested deeper than 64
   levels and tables wider than 100 columns, and stop once the result could not fit one document.
   Without script, Word files, PDFs and web pages are refused with that reason; Markdown and text
   still import.
3. **What is kept:** headings, emphasis, lists, tables and links from Word and web pages; words and
   simple lists from PDFs, whose layout is not always kept. Pictures are left out. The person is told
   in plain words what was left out.
4. **Links are safe:** only web, email and Kairan links survive as links; Markdown shown by Kairan
   still refuses raw HTML ([[ADR-0014 Documents Are Markdown Files]], rule 9).
5. **A draft of a new document** belongs to its author in their team, holds a title and Markdown, and
   is private like every draft: nobody else can learn it exists, and saving or discarding it writes
   no entry in the record ([[ADR-0015 One House Style For Documents]], rule 5). Creating the document
   removes it in the same change. A person who leaves the team keeps no access to it.
6. **The new-document page saves itself** a moment after each change, and when the page is left.
   Its first save makes the draft. "Your drafts" on the documents page lists them, to continue or
   discard.
7. **The file itself is not kept,** only the Markdown made from it.
8. **A title already taken gets the next free number** (the owner, 2026-12-16): "Holiday requests"
   imports as "Holiday requests 2.0", then "3.0", counting the existing one as 1.0. A title that
   already ends in " N.0" counts on from N. The person's own drafts of new documents count as taken,
   so importing one file twice gives two titles. The number is chosen when the draft is made; if the
   title is taken again by the time the document is created, that is said as for a typed title. Like
   [[ADR-0015 One House Style For Documents]] rule 4, this tells an importer that a document with that
   title exists in their team, even one they cannot read; nothing else about it.

## Why the browser

The security review of 2026-12-16 blocked the first version, which converted on the server. Small
crafted files made it run for hours or take hundreds of megabytes: a Word file whose zip showed the
size check one thing and the converter another, tables nested a dozen deep (397 bytes, 15 seconds,
doubling with each level), titles that slowed the text patterns down, and a 102 KB PDF that took
410 MB. The PDF reader, the Word reader and the HTML parser are each too large to box in safely on a
server every team shares. In the browser, a hostile file costs only the tab of the person who chose
it, as opening it in any other program would; the server never opens one.

## Consequences

- The server parses only Markdown and text from an upload. The browser's converters never run code
  from a file and refuse what they cannot read in plain words; the tests include the review's
  booby-trapped files.
- Four libraries join the app for Word, PDF and web pages, loaded in the browser only when such a
  file is imported; their versions and licences were checked when added. The PDF reader runs in the
  page, without a worker, WebAssembly or fonts, so the page's security policy is unchanged.
- Some PDFs in Chinese, Japanese or Korean may import with no text: their character maps are not
  served. Revisit if people need them.
- Drafts of new documents can pile up. Revisit with a clean-up after a long silence if they do.
- An imported title may already be taken in the team: that is found when the document is created,
  as for a typed one.
- Revisit if people import from Google Docs or Notion more than from files: that is
  [[Import And Sync]], not this.

## Related

- Extends: [[ADR-0014 Documents Are Markdown Files]] · [[ADR-0015 One House Style For Documents]]
- Idea: [[Import And Sync]]
- Epic: [[SOP Editor With Drafts]]
