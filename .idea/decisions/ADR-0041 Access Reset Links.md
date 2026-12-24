---
title: ADR-0041 Access Reset Links
created: 2026-12-20
updated: 2026-12-24
tags: [adr, decision, access]
status: accepted
decision: The team owner makes a one-time link, valid for 24 hours, that lets one member of the team set a new password; it ends that member's sessions and gives new recovery codes, and the record and the member's Account page show it
supersedes:
superseded_by:
---

# ADR-0041 Access Reset Links

## Context

[[Safe To Rely On]] asks: "A creator can reset a member's access with a one-time link, since no email is sent in
v1." Since Phase 3 Kairan sends email, but only for notices, never for signing in
([[ADR-0024 Live Notices To People And Their Assistants]]), and the published site has no email service yet.

What exists: a person who forgets their password uses one of their ten recovery codes
([[ADR-0003 Password Sign-In And Invite Links]]). Someone who has lost both has no way back. Invite links show
how a one-time link is kept: 32 random bytes, only their SHA-256 stored, a fixed lifetime. A person belongs to
at most one team at a time. A restored team has no passwords at all ([[ADR-0039 A Full Copy Of A Team And Its Restore]]).

The epic's "creator" is the person who made the team: its owner.

## Options

| Option | Pros | Cons |
|---|---|---|
| The team owner makes a one-time link and hands it over themselves | Works with no email service; the owner knows who the person is | The owner could use the link themselves |
| Email a reset link to the person | Nobody else sees the link | Email is for notices only, and the published site has no email service yet |
| The owner sets a temporary password | Simple | The owner knows the password, and it may never be changed |

## Decision

Decided by Claude while building Phase 5 on 2026-12-20, under the owner's instruction to build the whole app.
The owner can overturn any of it. Revised the same day after a security review.

1. **Only the team owner makes a reset link**, on the Team page, for a current member of their own team. Never
   for themselves: they use a recovery code.
2. **A link is 32 random bytes, and only its SHA-256 is kept.** It works for 24 hours and once. Making a new one
   for the same person withdraws the older one, and the owner can withdraw it. Leaving the team, or being
   removed, withdraws it too, and using it checks again that the person is still a current member of the team
   whose owner made it, so a link never reaches an account that has moved to another team.
3. **Opening it says whose access it resets and asks for a new password**, with the same rules as signing up.
   Setting it ends every session of that account, withdraws its old recovery codes and shows ten new ones once.
   The page also lists the account's working assistants' keys with one choice, on by default, to withdraw them
   all, so a key someone else made does not outlive a reset after a takeover; otherwise they stay, and the person
   can withdraw them on the Account page later.
4. **It is on the record and in front of the member.** The record holds one entry when a link is made and one
   when it is used, naming who for and by whom, never the link. The member's Account page shows when their
   access was last reset and by whom. A notice always belongs to a document, so none is sent, and no email.
5. **After a restore** the restore command prints the team owner's link once on the screen, never into a log or
   a file; the team owner then makes links for everyone else.

## As built

Built in Phase 5 on its branch, 2026-12-20 (62d3d42). Details the build settled within the rules above:

- The link is an address, `/reset/<link>`. Every link that does not work, whatever the reason, gets one identical
  answer, and a client that looks up too many links is told to wait.
- The owner's own id is compared in any letter case, so no spelling of it makes a link for themselves. Two uses of
  one link at once: exactly one wins. The 24 hours are also capped by the code itself, whatever the stored row says.
- Sign-in refuses an account with no password outright, in the time a wrong password takes, so a restored person
  gets in only through a link.
- The restore command makes the team owner's link through the same service, `makeRestoreLink`.
- After the security review ([[ADR-0042 The Phase 5 Security Review]]), in 7402ba2: a sign-in under way when a link is used gets no session; the
  member's own password change or recovery code also withdraws an open link, with one entry in the record for
  each, so the team owner sees why it went away; every answer of the reset page, its script path included, is
  never stored.

## Consequences

- A person who lost their password and their codes can get back in without email.
- The team owner can take over a member's account with a link. The record shows it each time, the member's own
  password stops working, and their Account page says who reset it; that is the price of signing in without
  email.
- Revisit when the published site has an email service and the owner wants reset links emailed to the person.

## Related

- Rule 2 amended by: [[ADR-0042 The Phase 5 Security Review]] (the member's own password change or recovery code withdraws an open link too)
- Rule 3 amended by: [[ADR-0049 The Pre-Release Security Review]] (using a link also disconnects Google and GitHub and stops the public links of the member's own documents)
- Builds on: [[ADR-0003 Password Sign-In And Invite Links]] · [[ADR-0024 Live Notices To People And Their Assistants]]
- Companions: [[ADR-0039 A Full Copy Of A Team And Its Restore]] · [[ADR-0040 Check Costs The Monthly Cap And The Team Key]]
- Epic: [[Safe To Rely On]]
