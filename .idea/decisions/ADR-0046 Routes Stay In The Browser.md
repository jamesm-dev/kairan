---
title: ADR-0046 Routes Stay In The Browser
created: 2026-12-21
updated: 2026-12-21
tags: [adr, decision, performance]
status: accepted
decision: The browser keeps working out which route a path is from the route list every page carries; the document page is brought back under its script budget by cutting what the invite-only work added to it, not by asking the server for routes, which left a tap doing nothing on an iPhone when that request failed
supersedes:
superseded_by:
---

# ADR-0046 Routes Stay In The Browser

## Context

The document page has a budget of 80 KB of gzipped JavaScript ([[SPECS]], Performance budget). It stood at 79.4 KB
after Phase 5. The invite-only work of 2026-12-21 ([[ADR-0044 Invite-Only Teams And Solo Accounts]],
[[ADR-0045 Sign-In With Google And GitHub]]) added eight pages: asking for access, the access requests page, the
approval link, the public link, the Google and GitHub callbacks, the sign-in stand-in and the Account sign-in page.
Measured with `pnpm perf`, the document page then sent 80.2 KB.

Compared file by file with develop, built side by side (gzipped, by the build's own manifest): 0.31 KB came from
SvelteKit's route list, which every page loads so the browser can tell which route a path is without asking, and
which grows with every page; 0.20 KB from the solo branches of the document page and the sidebar; and 0.27 KB from
the public link page importing the document text's component, which made the build put that component in a file of
its own.

## Options

| Option | Pros | Cons |
|---|---|---|
| Resolve routes on the server (`router.resolution: 'server'`) | Pages no longer carry the route list: the document page fell to about 77.3 KB, and new pages stop costing it | Built and run through the full browser suite on 2026-12-21: on iPhone (WebKit), two pages raised "Importing a module script failed", a route request that did not load. SvelteKit 3.5.2 waits for that request before anything that could fall back, so a failed one leaves the tap doing nothing; a page's own code failing to load, by contrast, falls back to a full page load. The first browser run also found styles missing, because the route answer named them relative to itself |
| Cut what the invite-only work added | Nothing changes in how pages load; every saving is ordinary code | Wins a few hundred bytes, so the margin stays thin and each new page has to be paid for |
| Accept 80.2 KB as a recorded regression | No work | The budget is broken from the first build of the invite-only work, and every later page makes it worse |

## Decision

Decided by Claude while building the invite-only work on 2026-12-21, under the owner's instruction to finish the
whole app. The owner can overturn it.

1. **Routes stay resolved in the browser**, SvelteKit's default. `vite.config.ts` sets no `router` option.
2. **The Google and GitHub callbacks are one page**, `/signin/[provider]/callback`: the two were identical but for
   the provider's name, and any other name answers 404. Their addresses, registered with each provider, are the
   same as before.
3. **The public link page imports the Markdown view through `DocumentBody.svelte`**, which re-exports it, so the
   build keeps the view inside the document page's own file. It is still the one component in the app that inserts
   HTML. The public page also sends no script at all (`csr = false`), as the privacy page does: it is a title and
   text, read-only.
4. **`pnpm perf` decides.** A page added later that pushes the document page over 80 KB is paid for in the same
   piece of work, or recorded as a regression with its reason.

## Consequences

- The document page sends 79.9 KB, measured by `pnpm perf` on 2026-12-21, over a margin of 0.1 KB. The next page
  added will likely need a saving of its own.
- Moving between pages costs no extra request, and a page whose code fails to load still falls back to a full load.
- Every page's route list names every page, the access requests page and the laptop-only stand-in among them, as it
  did before. Their code checks who is asking, and the stand-in answers 404 on the published site.
- Revisit if SvelteKit's server routing falls back to a full page load when its route request fails, or if the
  budget can no longer be met without it.

## Related

- Keeps: the JavaScript row of the performance budget in [[SPECS]]
- Prompted by: [[ADR-0044 Invite-Only Teams And Solo Accounts]] · [[ADR-0045 Sign-In With Google And GitHub]]
- Epics: [[Access Requests And Solo Accounts]] · [[Public Links For Solo Documents]] · [[Sign-In With Google And GitHub]]
