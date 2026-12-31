---
title: ADR-0011 Tailwind CSS For Styling
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: Tailwind CSS 4, themed with the spec page's tokens only
supersedes:
superseded_by:
---

# ADR-0011 Tailwind CSS For Styling

## Context

[[SPECS]] chose scoped Svelte CSS with the spec page's design tokens, and turned Tailwind down for its
weight and for bringing a second look to fight. On 2026-12-15 the owner asked for Kairan to use
Tailwind CSS, together with a landing page, and for everything to be mobile-first.

## Options

| Option | Pros | Cons |
|---|---|---|
| Tailwind 4, with its palette switched off and the spec's tokens as the theme | The owner's choice; one vocabulary for every screen; phone-first breakpoints are the default way to write it; only the classes used are shipped | A build plugin and a Prettier plugin; long class lists in markup |
| Tailwind 4 with its default palette | Nothing to configure | Hundreds of colours that are not Kairan's, so the look drifts |
| Keep scoped Svelte CSS | No new tools | Not what the owner asked for |

## Decision

Tailwind CSS 4.3.5 through `@tailwindcss/vite`, set up in `app/src/app.css`. Its default colours
are switched off (`--color-*: initial`), so a class can only name the spec page's colours: `paper`,
`ink`, `mute`, `line`, `soft`, `accent`, `hi`, `mint`, `mint-ink`, `black`, `white`, `red`, `blue`
and `green`, each with its dark value through `light-dark()`. Fonts are `font-sans` (Inter) and
`font-display` (Space Grotesk). `prettier-plugin-tailwindcss` keeps class order consistent.

Every existing page moved to Tailwind classes with no visible change, checked by screenshots in light
and dark. Unprefixed classes are the phone layout; `sm:`, `md:` and `lg:` only add to it.

## Consequences

- Styles live in the markup, not in `<style>` blocks. A pattern used on several screens becomes a
  component, not a shared class.
- The stylesheet is one file of about 21 KB before compression. It counts against the cold-open
  budget, not the JavaScript one.
- The security policy is unchanged: the stylesheet is a file, not an inline style.

## Related

- Supersedes the "Styling / UI" row of [[SPECS]], not a note.
- Decided with the owner's request for a landing page, 2026-12-15.
