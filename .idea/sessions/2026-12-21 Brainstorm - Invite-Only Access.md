---
title: 2026-12-21 Brainstorm - Invite-Only Access
created: 2026-12-21
updated: 2026-12-21
tags: [session, brainstorm, access]
status: done
---

# 2026-12-21 Brainstorm - Invite-Only Access

A short capture for `/epic`, not a full session: four ideas from the owner, with the choices they made,
on the day every phase was built and merged and only the owner's steps and the release were left.

## Intent ledger

- **Real goal:** control who gets a team, and with it Kairan's AI and its costs, before the site is
  public; let anyone else still try writing on their own; and make signing in easier with Google or
  GitHub.
- **Success in 6 months:** every team on the site came from an invite or an approved request, no AI check
  ever ran for someone nobody let in, and people who tried Kairan alone could share what they wrote.
- **Binding constraint:** no domain yet, so no email at first: whoever runs Kairan sends approval links by
  hand until the email service ([[ADR-0043 Resend Email And OpenAI As Second AI Company]]) has a
  domain to send from.
- **Explicitly not:** sharing a team's documents by public link, paid plans ([[Paid Plans]] stays out),
  or any sign-in provider beyond Google and GitHub.
- **Corrections from the user:** the owner first picked from options ("Not yet, use netlify.app", "Resend",
  "OpenAI"), then wrote the access model in their own words (in [[Invite-Only Teams And Access Requests]]
  and [[Solo Accounts]]), then answered four follow-ups: a link opens for anyone at all, read-only; an
  approved request gets their own new team; a solo account invited into a team joins with the same
  login; and the "coming soon" Google and GitHub buttons: "make them work both".

## Ideas produced

People And Agents:
- [[Invite-Only Teams And Access Requests]] — the owner's: a public form, approved by whoever runs Kairan,
  whose link starts the person's own team. 4 / 3 / 4.
- [[Solo Accounts]] — the owner's: the usual sign-up gives an account with no team, documents for
  oneself only, no AI and no team tools. 3 / 4 / 3.
- [[Public Read-Only Links]] — the owner's: a solo document shared by a link anyone can read. 3 / 2 / 4.
- [[Google And GitHub Sign-In]] — the owner's: the two "coming soon" buttons made real. 3 / 3 / 4.
- [[Accounts And Invite Links]] — extended, not re-proposed: invite links keep deciding who joins a team.

## Decisions

- Recorded in [[ADR-0044 Invite-Only Teams And Solo Accounts]] and
  [[ADR-0045 Sign-In With Google And GitHub]], which supersedes
  [[ADR-0003 Password Sign-In And Invite Links]]. The same day's other choices, Resend for email and
  OpenAI as the second AI company, are in [[ADR-0043 Resend Email And OpenAI As Second AI Company]].
- Epics, all in Phase 5 so they are in before the release: [[Access Requests And Solo Accounts]] ·
  [[Public Links For Solo Documents]] · [[Sign-In With Google And GitHub]].

## Next steps

- [ ] Whoever runs Kairan sets up a Google app and a GitHub app for the published address at release.
- [ ] Choose a domain, so approval links and reminders can go out by email.

Up: [[INDEX]]
