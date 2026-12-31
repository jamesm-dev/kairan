---
title: ADR-0048 Functional Source License
created: 2026-12-23
updated: 2026-12-23
tags: [adr, decision, license, growing-past-v1]
status: accepted
decision: Kairan's code is under FSL-1.1-MIT, the Functional Source License with the MIT license two years on; what came from tateru keeps tateru's MIT license
supersedes:
superseded_by:
---

# ADR-0048 Functional Source License

## Context

The spec left the license "Not chosen", while the repository still carried the MIT license it was started with, the
one tateru ships. MIT lets anyone copy Kairan, run it and sell it, and Kairan plans [[Paid Plans]].

On 2026-12-23 the owner said what the license has to allow: "I want it to be built in public for building network in
linkedin but I want this also to be a legit product".

## Options

| Option | Pros | Cons |
|---|---|---|
| Keep MIT | The most open: anyone may read, run, change and sell it | Anyone may also run a paid copy of Kairan; nothing protects the product |
| AGPL-3.0 | Open source; whoever runs a changed copy as a website must publish their changes | A competitor may still run Kairan as a paid service, as long as they share their changes |
| All rights reserved | The strongest protection: nobody may use the code without permission | Reads as closed even when the code can be read; nobody may try it on their own computer |
| FSL-1.1-MIT, the Functional Source License | Anyone may read, change and use the code for anything but a competing product or service, inside their own company included; each version becomes MIT two years after it is made available | Not open source by the usual definition; the protection of each version ends after two years |

## Decision

Chosen by the owner on 2026-12-23, on Claude's recommendation: **FSL-1.1-MIT**, its text as published at
fsl.software, with the notice "Copyright 2026 James Malatabon", in `LICENSE` at the root.

What came from tateru, as it came, keeps tateru's own MIT license, kept in `LICENSE-tateru`: it was published under
MIT already, and saying so keeps the two apart. What Kairan added or changed is under the FSL. The root `README.md`
says both.

## Consequences

- The repository can be made public for building in public without letting anyone sell a copy of Kairan. Making it
  public is a separate step, which the owner takes on GitHub.
- Before it is public, three things are worth knowing: the scan of the whole history on 2026-12-23 found no secret
  (249 commits); 15 commits name the owner's personal email address as their committer; and the mediator's held-back
  test cases would be public too, where an AI model could learn them, which would weaken them as a fair test.
- Each version becomes MIT two years after it is made available, so the product has to stay ahead through what is
  built next and the service around it, not through the code alone.
- Outside contributions would need the contributor's agreement to the FSL before they are merged.
- No lawyer has read this choice. Worth one before the first paid plan.
- Revisit if outside contributors want in, or if a buyer or investor asks for another license.

## Related

- Note: [[Paid Plans]]
- Theme: [[Growing Past V1]]
