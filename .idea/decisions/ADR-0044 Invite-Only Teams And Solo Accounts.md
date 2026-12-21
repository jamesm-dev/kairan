---
title: ADR-0044 Invite-Only Teams And Solo Accounts
created: 2026-12-21
updated: 2026-12-21
tags: [adr, decision]
status: accepted
decision: A team only by invite or approved request; everyone else is solo, sharing by public link
supersedes:
superseded_by:
---

# ADR-0044 Invite-Only Teams And Solo Accounts

## Context

Until now anyone could sign up, and every account that did not arrive by an invite link started a team
of its own. [[ADR-0042 The Phase 5 Security Review]] named what that allows: one person with several
addresses starts several teams, each with its own cap on Kairan's key, and uses up the site's monthly
ceiling.

On 2026-12-21 the owner set the rule in their own words ([[Invite-Only Teams And Access Requests]],
[[Solo Accounts]]): joining is by invite; anyone else can ask for access with their email, role and team
name, and once the owner approves, a link lets them finish signing up; the usual sign-up still works, but
gives an account with no team, no AI and no team tools, whose documents are for that person alone and are
shared only by a link anyone can open ([[Public Read-Only Links]]). Asked four follow-ups, the owner chose:
a link opens for anyone at all, read-only; an approved person gets their own new team; a solo account
invited into a team later joins with the same login.

"Me", in the owner's words, is whoever runs Kairan. Email addresses are not checked
([[ADR-0003 Password Sign-In And Invite Links]]), so an address alone proves nothing.

## Options

Who gets a team:

| Option | Pros | Cons |
|---|---|---|
| Anyone who signs up, as built | No waiting | Open sign-up reaches Kairan's key and its ceiling |
| An invite or an approved request; everyone else solo | Nobody uses the AI unless let in; anyone can still try writing | Every page must say what a solo account sees |
| An invite or an approved request, no sign-up at all | The simplest | Nobody can try Kairan without waiting |

Who approves requests:

| Option | Pros | Cons |
|---|---|---|
| A server setting naming admin addresses | Easy to change | Addresses are not checked: whoever signs up first with that address becomes admin |
| A command run against the database | Only someone with the database can make an admin | A command, not a page |
| The first account on the site | Nothing to set | Whoever is first on a public site wins |

Who opens a solo document's link: anyone signed in (Claude's recommendation), or anyone at all (the
owner's choice).

## Decision

The owner's rules, 2026-12-21, with the parts they left open settled here:

1. **A team starts only from an approved request's link**, or from the seed and the restore command. The
   sign-up form never starts one, and the "start a team" page goes. Invite links work as before: a person
   who arrives by one joins that team.
2. **Anyone can ask for access** on a public page with an email, a role and a company or team name. One
   address has at most one waiting request: asking again updates it. The page is slowed per client, as
   sign-in is ([[ADR-0042 The Phase 5 Security Review]]). A request asked again after a decline waits
   again, and the admin sees the earlier decline; a waiting request changed by asking again shows when it
   was changed. A request is removed 180 days after it is declined, or after its link is used or runs out:
   the privacy page says so.
3. **A site admin is made only by a command** that whoever runs Kairan runs against the database, which
   marks one account, and another that unmarks it. Never a page and never a setting, for the reason in the
   options. A site admin sees an Access requests page; for anyone else it does not exist (404).
4. **Approving** makes a link with a 256-bit token, kept only as its hash, that works once and for 7 days.
   It is shown once to the admin to copy, and sent by email when an email service is set
   ([[ADR-0043 Resend Email And OpenAI As Second AI Company]]); with no domain yet, the admin sends it by
   hand. The link is for the request's address: it lets that address sign up, or sign in if it already
   has an account, and then starts a new team named from the request, with that account as its owner. An
   account already in a team is told to leave it first, since an account is in one team at a time. A
   decision keeps who made it and when on the request; the new team's record begins with the team's
   start, naming the request.
5. **A solo account** is an account with no team. It has its Account page (email, password, recovery
   codes, deleting the account), its Dashboard, and its own documents: create, edit through drafts, make
   official, download in every format, archive, and share by link. It has no Team page or any page under
   it, no AI checks, no assistant keys, no team key, no document-owner settings, no invites and no
   departments.
6. **A solo document** has no team and names its owner. Only its owner reads or changes it. Making a
   draft official needs no round, since nobody else is asked; every change still goes through `record()`
   with its event ([[ADR-0005 One Event Log With Current-State Tables]]), naming no team, so no team's full
   copy ever holds a solo document's words, even after its owner joins a team. The public example stays the
   one document of no team with no owner.
7. **A solo account invited into a team** joins it with the same sign-in. Its own documents stay its own,
   shown apart from the team's, and never become the team's. Leaving the team makes it solo again.
8. **A solo document's link** opens for anyone at all, read-only, with no account. One live link per
   document; turning it off, or making a new one, stops the old one at once. Its token is 256 random bits
   and only its hash is kept. The page shows the title and the official text only: no draft, record, name
   or email. It asks search engines not to index it, sends no referrer, is never cached, and is slowed per
   client; a wrong or stopped link is a plain 404. Turning a link on or off is recorded on the document. A
   team's document can never have one.
9. **Deleting a solo account** stops its links and leaves its documents readable by nobody. As for every
   document, their words stay in the record, which refuses deletes; the privacy page says so.
10. **The seed** adds a solo demo person, and makes the demo team owner a site admin on a computer.

## Consequences

- Open sign-up no longer reaches Kairan's key: a solo account runs no checks, and every team was let in
  by an invite or an approval. ADR-0042's finding about many teams from one person is answered.
- Every route must say what a solo account sees. A route-by-route test is what keeps a forgotten one
  from showing a team tool.
- A shared link that leaks can be read by anyone it reaches: the owner's chosen trade. The page that turns
  a link on says so.
- Approvals wait on whoever runs Kairan. Revisit if requests start waiting more than a day or two.
- Making someone an admin needs the database, which only whoever runs Kairan has.

## Related

- Epics: [[Access Requests And Solo Accounts]] · [[Public Links For Solo Documents]] · [[Sign-In With Google And GitHub]]
- Answers: [[ADR-0042 The Phase 5 Security Review]] (anyone could start a team)
- Builds on: [[ADR-0016 Choosing Who Sees A New Document]] · [[ADR-0039 A Full Copy Of A Team And Its Restore]] · [[ADR-0040 Check Costs The Monthly Cap And The Team Key]]
