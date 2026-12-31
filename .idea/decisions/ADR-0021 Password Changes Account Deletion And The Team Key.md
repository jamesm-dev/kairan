---
title: ADR-0021 Password Changes Account Deletion And The Team Key
created: 2026-12-17
updated: 2026-12-20
tags: [adr, decision, access, accounts]
status: accepted
decision: A deleted account is emptied, never removed, and a team's own key is locked under a secret the database does not hold
supersedes:
superseded_by:
---

# ADR-0021 Password Changes Account Deletion And The Team Key

## Context

On 2026-12-17 the owner asked for three sections on the Account page: changing a password, a danger
zone, and, for team owners, the key the mediator will run on. Asked what the danger zone does, the owner
chose deleting one's own account, a team owner only once nobody else is in the team. Asked what the
key section holds, the owner chose the team's own Claude key: the first task of
[[Own AI Key Per Workspace]], brought forward from Phase 5.

Two things constrain it. The record is append-only and names people through their membership's label
([[ADR-0005 One Event Log With Current-State Tables]]), and its rows point at the account. And Kairan has
no way yet to hand a team to someone else, nor to erase what a person wrote ([[Compliance Exports And Erasure]] is parked).

## Options

What deleting an account does to the account's row:

| Option | Pros | Cons |
|---|---|---|
| Remove the row | Nothing of the person is left | Breaks every entry that points at it, and the record refuses deletes |
| Empty it | The record stays whole; the email is free to sign up again | The row and the label stay, with no way in |

Where the secret that locks a team's key lives:

| Option | Pros | Cons |
|---|---|---|
| In the database | Nothing to set up | Whoever reads the database reads the keys |
| A server setting, `TEAM_KEY_SECRET` | A copy of the database alone opens nothing | One more setting on Netlify, and a key locked under a lost secret is lost |

## Decision

1. **Changing a password** needs the current one and the new one twice, with the same rules as signing up.
   Every other browser is signed out; this one stays signed in. Recovery codes keep working. Wrong
   current passwords are slowed down as wrong sign-ins are, counted for the account and for the browser.
2. **Deleting an account** needs the person's password. The account is emptied: its email, password,
   sessions, recovery codes, private drafts, drafts of new documents and direct shares are gone, and its
   memberships end as when the owner removes a member. The email can sign up again, as a new person.
   Changes still waiting are left to the rules for a member who was removed.
3. What the person wrote stays in documents and in the record, under their label. Every team they
   left records it, as `member.left`.
4. **A team owner** can delete their account only once nobody else is in their team. The team then stays,
   with its documents and record, and nobody can reach it. Its invite links are withdrawn, and its
   Claude key, which the owner paid for, is removed with the account. Erasing the rest waits for
   [[Compliance Exports And Erasure]].
5. **A team's own Claude key** is set, replaced and removed by the team owner only. It is locked with
   AES-256-GCM from `node:crypto` under `TEAM_KEY_SECRET`, with the team's id bound in, and shown only by
   its last four characters. It never comes back to a page, a log, an error or the record; the record
   says only that a key was added, replaced or removed.
6. On the published site the key can be saved only once `TEAM_KEY_SECRET` is set; until then the section
   says so. On a computer or in a test, where the data is local, a secret kept with the local data
   stands in for it.
7. Nothing uses the key yet. The mediator, its models and what happens when a key fails stay in
   [[Clash Check On Submit]] and [[Own AI Key Per Workspace]].

## Consequences

- Deleting an account cannot be undone, and the page says so.
- A team owner alone in a team can leave behind a team nobody reaches, until erasure is built.
- Netlify needs `TEAM_KEY_SECRET` before a team owner can save a key there. Changing it makes every saved
  key unreadable: they must be entered again.
- Revisit when teams can be handed over, and when erasure is built.

## Related

- Rule 2 amended by: [[ADR-0026 A Waiting Change Goes Back When Its Author Leaves]] (changes still waiting go back to their author at once)
- Rules 1 and 2 amended by: [[ADR-0042 The Phase 5 Security Review]] (a password change also withdraws the person's assistant keys unless they untick the box, and their open reset link with an entry in the record; neither a password change nor a deletion goes through if the password changed while it was being checked)
- Rule 5 amended by: [[ADR-0022 A Team AI Key From Six Companies]] (the key may be from Anthropic, OpenAI, Google, Mistral, xAI or DeepSeek, the company bound into the lock)
- Builds on: [[ADR-0003 Password Sign-In And Invite Links]] · [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0013 Roles Are Sets Of Permissions]]
- Epics: [[Accounts And Document Access]] · [[Own AI Key Per Workspace]]
