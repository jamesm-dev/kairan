---
title: CHANGELOG
created: 2026-12-15
updated: 2026-12-26
tags: [changelog, management]
status: active
---

# CHANGELOG

Nothing has been released. Entries say what was finished and checked on this computer.

## 2026-12-26

Two more browser tests stop failing now and then under a whole push's load. Not released.

- The keyboard walk-through on the laptop starts its Shift+Tab step from the document page's Edit link, a control only the new page has, and checks that Tab comes back to it. After Enter on a link, SvelteKit changes the address before it shows the page, and on the laptop the old page takes key presses while the fade between pages begins; on a push on 2026-12-26 Tabs pressed at once landed there, SvelteKit then put focus back at the top, and the test found nothing focused. Making the fade start 400 ms late showed it 5 times in 6 before and never after. Its sign-in step gets 15 s, as other steps that check a password do — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md)
- The test in which Google takes over an account made with a password waits for the Account page's scripts to start before it opens the claim page again. On iPhone, a visit begun while they loaded made SvelteKit load the Account page again, which called the visit off — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md)

## 2026-12-25

Eight more browser tests stop failing now and then, on a busy laptop or on GitHub, and GitHub's checks stop failing on a false alarm and on a date with a comma, and get 30 minutes to run. Not released.

- GitHub has checked every pull request that changes the app since 2026-12-24, when the repository went public, and each run failed on one unit test. That test makes sure the job Kairan runs every 15 minutes carries no AI client, database engine or other heavy package. It read pnpm's folder names as packages: on Linux the folder of the database toolkit, drizzle-orm, names the in-process database it can work with. Nothing heavy was bundled. The test now looks at the package each file comes from, and its own small test holds the path GitHub reported. The board had said no check ran on #73 and #74; they ran and failed on this test — [Clash Check On Submit](../.idea/epics/Clash%20Check%20On%20Submit.md)
- The Dashboard's chart names each day the same way in every browser, "Fri 11 Dec". GitHub's iPhone browser, WebKit on Linux, has newer date data that writes "Fri, 11 Dec", so its Dashboard test failed once the unit tests passed. The document page's scripts are 1 byte over their 80 KB budget with this change (81,921 bytes gzipped, from 81,920): the byte is the chart file's new name in the list of pages every page carries, and the room left was none — [Live Notices](../.idea/epics/Live%20Notices.md)
- GitHub's check of a pull request may run for 30 minutes, not 20. A whole run takes about 20, the unit tests alone 7 to 11 on GitHub's machines, and two runs on #80 were stopped at the limit partway through the browser tests: cancelled, not failed. On a public repository the longer limit costs nothing (ADR-0027) — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)

- The recovery code test gets 90 s in all, and 15 s for each step that checks a password or a code, which is slow on purpose. Under a whole push's load on iPhone it ran past its limits twice, on 2026-12-17 and 2026-12-24 — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- The accessibility test of a real reset link waits for the Team page to finish loading before it presses Reset access, as the rest of that file already does. Pressed straight away under load, the press never reached the server. Reset access itself worked every time it was pressed with the page's scripts up to 3 s late, so the app was not at fault — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md)
- The two tests that answer a clash with the page's scripts off wait up to 15 s for each answer to come back, then read the page. Under a whole push's load on iPhone, on 2026-12-25, "Keep mine" still showed 5 s after it was pressed. The test of a clash found by the checker and the test of a clash over one step now share one way to press and wait — [Settling A Clash](../.idea/epics/Settling%20A%20Clash.md)
- Two more get the time a busy laptop needs, after a push on 2026-12-25 failed each once. Asking for access, the first step of every test that starts a team, waits up to 15 s for "Thank you": on Android the form was still sending at 5 s. The review before sending a change gets 90 s, as its file's other tests of several people do: on iPhone it ran past 30 s — [Access Requests And Solo Accounts](../.idea/epics/Access%20Requests%20And%20Solo%20Accounts.md)
- Signing in with GitHub on a computer stops failing now and then under a whole push's load. There the site's own server plays Google and GitHub, and asks itself for the token and the email as it would ask them. On iPhone, on 2026-12-25, the page said "GitHub did not answer as expected" once. The likeliest cause: one of those requests went out on a connection the server had just closed, as a unit test's stand-in did on 2026-12-20. Each of the stand-in's answers now closes its connection. The published site asks Google and GitHub themselves, so it never had this — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md)
- The test of deadlines in a reader's own time zone waits for the Activity page's scripts to start before it opens the Dashboard. On GitHub's iPhone browser, on 2026-12-25, it left while they were still loading: that stopped them, SvelteKit loaded the Activity page again, and the trip to the Dashboard was called off. A person who taps a link is already covered, as the app waits out such an error while someone leaves — [Approval Rounds](../.idea/epics/Approval%20Rounds.md)

## 2026-12-24

The repository goes public, a security review before release closes the gaps it found, Phase 6 is planned for large organizations, and two iPhone browser tests stop failing now and then. Not released.

- The GitHub repository is public, under the Functional Source License (FSL-1.1-MIT). `main`, the page visitors see first, carries the license and says all six phases are built in `develop` and none is released (#71). The held-back clash test cases are public with it, so a new set kept out of git is needed before a scoring run counts — [ADR-0048](../.idea/decisions/ADR-0048%20Functional%20Source%20License.md)
- Two iPhone browser tests stop failing now and then. The public link test opens its page again instead of reloading it: on iPhone a reload sent "Turn on the link" a second time, so the test could check a link that had just been replaced. The objection test waits up to 15 s for the server to answer each objection, and checks it was taken, instead of trusting the objection box to fold away, which it can do before the answer is in — [Public Links For Solo Documents](../.idea/epics/Public%20Links%20For%20Solo%20Documents.md), [Gated Documents And Overrides](../.idea/epics/Gated%20Documents%20And%20Overrides.md)
- The approval test in which two people object in turn waits for the server's answer the same way. It had the same folded-box check, though it had not failed yet. Both tests now share one step for objecting — [Approval Rounds](../.idea/epics/Approval%20Rounds.md)
- A security review of the whole app before release, with big teams in mind, read it in four parts. What it found is fixed below, each with its test, apart from a few kept on purpose, each with its reason. Single sign-on, two-step sign-in, an audit log and the rest a large company asks for are planned for after release — [ADR-0049](../.idea/decisions/ADR-0049%20The%20Pre-Release%20Security%20Review.md)
- Adding Google or GitHub to an account asks for its password, or, for an account with none, a sign-in in the last 10 minutes; setting a first password and making an assistant key ask the same. Someone at a laptop left signed in can no longer leave themselves a way back in — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md), [ADR-0049](../.idea/decisions/ADR-0049%20The%20Pre-Release%20Security%20Review.md)
- An account no provider has shown to be its own can be taken over by the person Google or GitHub says owns the email. Kairan asks "Is this account yours?", and taking it over ends the old password, every session, connection and key. Before, someone could sign up first with another person's email and keep the account. The privacy page lists the cookie that holds the question for those 10 minutes — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md)
- Signing in with a recovery code, or setting a password with a reset link, disconnects Google and GitHub, so whoever had the account loses that way in too. A reset link also stops the account's public links — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md)
- Approving a request for access says when the account was made and how it signs in, and warns when no provider has shown its email to be its own. An approval is refused when the request changed after the admin read it — [Access Requests And Solo Accounts](../.idea/epics/Access%20Requests%20And%20Solo%20Accounts.md)
- Leaving or being removed from a team withdraws that person's assistant keys, and archiving a document stops its public link — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md), [Public Links For Solo Documents](../.idea/epics/Public%20Links%20For%20Solo%20Documents.md)
- Once published, the links Kairan makes (invites, reset links, public links, downloads) use the published address, never the one a request came in on. The AI clients ignore stray settings on the computer they run on, and an OpenAI answer that does not say how many tokens it used is counted at the most it could have cost — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md)
- Built for going live, not switched on yet: a database login for the published app that can add to the record but never change or remove it, and cannot change the tables. Going live connects with it; app/README.md has the steps — [ADR-0050](../.idea/decisions/ADR-0050%20The%20App%20Runs%20As%20A%20Role%20That%20Owns%20Nothing.md)
- Phase 6, Ready for a large organization, is planned for after the release, in five epics: an audit log of sign-ins and access changes that a team owner reads and exports ([Audit Log And Security Events](../.idea/epics/Audit%20Log%20And%20Security%20Events.md)), two-step sign-in a team can require ([Two-Step Sign-In Required By Teams](../.idea/epics/Two-Step%20Sign-In%20Required%20By%20Teams.md)), a company's own single sign-on that adds and removes people ([Single Sign-On And Provisioning](../.idea/epics/Single%20Sign-On%20And%20Provisioning.md)), teams that outlive one owner ([Team Ownership And Policies](../.idea/epics/Team%20Ownership%20And%20Policies.md)), and a way to report a vulnerability, terms, tested backups and replaceable secrets ([Disclosure Terms And Operations](../.idea/epics/Disclosure%20Terms%20And%20Operations.md)). Nothing in it is built yet — [ROADMAP](../.idea/ROADMAP.md)

## 2026-12-23

A calmer Dashboard, an Activity panel that is an overview, and a landing page that catches up, checked on this computer. Not released.

- Kairan has a license: the Functional Source License with the MIT license two years on (FSL-1.1-MIT). Anyone may read the code and use it, except to compete with Kairan; what came from tateru keeps its MIT license — [ADR-0048](../.idea/decisions/ADR-0048%20Functional%20Source%20License.md)
- The Dashboard opens with three numbers at a glance (what waits for you, new notices, your documents) beside a chart of the team's last two weeks: how many updates people made to your documents each day, a change of ten steps counted once, Kairan's and the checker's own entries left out. A bar names the documents worked on under a pointer, a screen reader is told each day in words, and the documents most worked on are links under it — [Live Notices](../.idea/epics/Live%20Notices.md)
- Notices on the Dashboard are one row a document instead of one a notice, with how many there are and whether any is new. Opening the row marks the rest of that document's notices read too — [Live Notices](../.idea/epics/Live%20Notices.md)
- The Activity panel beside a document is an overview: Pending, Conflicts and the latest three changes, with who, when and why. Every change, old against new and in pages, is on the activity page, one link away — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md), [ADR-0047](../.idea/decisions/ADR-0047%20Activity%20Panel%20Is%20An%20Overview.md)
- "Why?" opens beside the text instead of from the bottom, as wide as the Activity panel, and its edge widens both; on a phone it still rises from the bottom. The keyboard lands in it, and Escape closes it — [Decision Record Beside The Document](../.idea/epics/Decision%20Record%20Beside%20The%20Document.md)
- How changes go out is changed in a sheet over the page, which closes once saved. The form in a sheet is one shared piece, which asking for the password again uses too — [Approval Rounds](../.idea/epics/Approval%20Rounds.md)
- The landing page catches up: "Ask for access" is the way in, a section lists what a team gets today, and the last band says teams join by invite, with solo accounts, read-only links and Google and GitHub sign-in
- A box ticked or text typed before a page has finished loading stays as it was left. Before, the page undid it when its script started, so Save kept the old choice while saying it was saved

## 2026-12-22

Two fixes, and a tidier Account page and Team data page, checked on this computer. Not released.

- The notice choices move off the Account page onto their own page, `/account/notices`, like how you sign in. Account keeps a "How notices reach you" row with three small tiles that count them at a glance: how many kinds come straight away, how many wait for the daily summary, and for how many of the kinds that need you email is on. Emails link straight to the new page, and a solo account has no such page — [Live Notices](../.idea/epics/Live%20Notices.md), [Email When Nobody Is Listening](../.idea/epics/Email%20When%20Nobody%20Is%20Listening.md)
- The privacy page and the Claude Code help page open with a link back: to the Account page, or, on the privacy page for someone signed out, to sign in — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md), [Notices In The Assistant](../.idea/epics/Notices%20In%20The%20Assistant.md)
- The Account page is grouped: "Sign-in and security" holds the password, how you sign in, the recovery codes and signing out here, then Notices, the assistant keys, the team's AI key for an owner, Privacy, and the danger zone last — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- Team's "Full copy" is now "Team data": one Download row like the Account page's, whose button asks for the password in a sheet that rises from the bottom on a phone, and what the file holds and leaves out side by side, ticked and crossed. Asking for the password again is one shared piece, which deleting an account uses too — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md)
- When two changes meet and the database undoes one of them, its person is asked to try again on the form they used instead of being shown an error page: sharing a document, making one, sending a change, an owner's edit, removing a member and deleting an account. A change sent for agreement is saved before the document moves on, so when only moving on is undone it stays sent and the schedule moves it on. Any other change undone that way says so on the error page, and to look before trying again, rather than "Something went wrong on our side". On Supabase this happens when a share and a member leaving lock the same rows in opposite orders
- The Google and GitHub sign-in tests and the solo account tests let each page finish loading before visiting the next, after iPhone runs in which the page just opened loaded itself again and cut the next visit short — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md), [Access Requests And Solo Accounts](../.idea/epics/Access%20Requests%20And%20Solo%20Accounts.md)

## 2026-12-21

Invite-only teams, solo accounts with public links, and Google and GitHub sign-in are built and merged into develop in #57, with Resend email and an OpenAI adapter. The checks pass on this computer. Not released.

- A team starts only from an invite or an approved request. Anyone can ask for access with an email, a role and a team name; a site admin, made only by a command run against the database, approves or declines each request on the Access requests page, and an approval gives a one-time link, open 7 days, that finishes signing up and starts their team — [Access Requests And Solo Accounts](../.idea/epics/Access%20Requests%20And%20Solo%20Accounts.md), [ADR-0044](../.idea/decisions/ADR-0044%20Invite-Only%20Teams%20And%20Solo%20Accounts.md)
- Signing up any other way gives a solo account: its own documents, for itself alone, with no AI checks, no assistant keys and no Team page. Invited into a team later, the same account joins, and its own documents stay its own — [Access Requests And Solo Accounts](../.idea/epics/Access%20Requests%20And%20Solo%20Accounts.md)
- The owner of a solo document can turn on a link that anyone opens without an account, read-only, showing only the title and the official text; turning it off stops it at once — [Public Links For Solo Documents](../.idea/epics/Public%20Links%20For%20Solo%20Documents.md)
- "Continue with Google" and "Continue with GitHub" work, checking state and PKCE and trusting only a verified email. An address that already has an account connects them on Account instead, and can disconnect them without being left with no way in. On this computer a stand-in plays both — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md), [ADR-0045](../.idea/decisions/ADR-0045%20Sign-In%20With%20Google%20And%20GitHub.md)
- Email goes out through Resend, with one idempotency key per email, once the owner sets the key and a sending address at a verified domain; a team's OpenAI key runs checks once an OpenAI model has a recorded passing score — [Email When Nobody Is Listening](../.idea/epics/Email%20When%20Nobody%20Is%20Listening.md), [Own AI Key Per Workspace](../.idea/epics/Own%20AI%20Key%20Per%20Workspace.md), [ADR-0043](../.idea/decisions/ADR-0043%20Resend%20Email%20And%20OpenAI%20As%20Second%20AI%20Company.md)
- The document page's scripts go from 80.2 KB back under the 80 KB budget: one page serves both sign-in callbacks, and the public link page sends no script and no longer splits the document text's view into a file of its own. Routes stay resolved in the browser; asking the server for them left a tap doing nothing on an iPhone when that request failed — [ADR-0046](../.idea/decisions/ADR-0046%20Routes%20Stay%20In%20The%20Browser.md)
- In #58, where Google or GitHub sends someone back now sends no script: on an iPhone the page could load itself again, find its one-time sign-in used, and say sign-in stopped to someone it had just signed in. The header is hidden there, since it is written before a new account exists — [Sign-In With Google And GitHub](../.idea/epics/Sign-In%20With%20Google%20And%20GitHub.md)
- The demo gains solo@kairan.test, an account with no team, and demo@kairan.test answers requests for access; app/README.md says how to try each part
- Migrations 0021 and 0022 add access requests, public links, Google and GitHub links and the site admin mark

- On Supabase, with the owner's yes: migrations 0021 and 0022, applied together in one transaction after #57 merged. Checked there afterwards: 23 migrations recorded, the three new tables, the two new columns and the two rules that keep a public link on a solo document in place, and the example document and its 11 record entries unchanged
- On Supabase, with the owner's yes: migrations 0012 to 0020, applied together in one transaction. Checked there afterwards: 21 migrations recorded, the new tables and columns in place, and the example document and its 11 record entries unchanged

## 2026-12-20

Phase 5 is built on its branch, merged into develop in #54. The checks pass on this computer. Not released.

- The team owner downloads a full copy of the team as a signed zip: its documents, record, people and settings, and no secret. Restored into an empty database, every row is back and the pages read the same — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md), [ADR-0039](../.idea/decisions/ADR-0039%20A%20Full%20Copy%20Of%20A%20Team%20And%20Its%20Restore.md)
- Every check is costed. The team owner sets a monthly limit on the Costs page, which shows this month's and last month's spend; a check past the limit, or past Kairan's own ceilings, waits and says why, and runs when the month turns or the limit is raised — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md), [ADR-0040](../.idea/decisions/ADR-0040%20Check%20Costs%20The%20Monthly%20Cap%20And%20The%20Team%20Key.md)
- A team owner can give a member who lost their password and recovery codes a one-time reset link that works for 24 hours; using it signs every device out, gives new recovery codes and keeps the member's documents — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md), [ADR-0041](../.idea/decisions/ADR-0041%20Access%20Reset%20Links.md)
- A public privacy page says what Kairan keeps, what goes to the AI company, the cookies it sets and how long things are kept — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md)
- A team's own AI key runs only models with a recorded passing score on the held-back set; none is offered yet, because no paid scoring run has been made. A failing key is marked once and shown to the team owner, and its checks wait rather than move to Kairan's key — [Own AI Key Per Workspace](../.idea/epics/Own%20AI%20Key%20Per%20Workspace.md), [ADR-0040](../.idea/decisions/ADR-0040%20Check%20Costs%20The%20Monthly%20Cap%20And%20The%20Team%20Key.md)
- A security review of the whole app, and the fixes it called for: every call to Claude is counted whatever its answer, a sign-in under way gets no session after a password change or reset, and heavy downloads and full copies are limited — [Safe To Rely On](../.idea/epics/Safe%20To%20Rely%20On.md), [ADR-0042](../.idea/decisions/ADR-0042%20The%20Phase%205%20Security%20Review.md)
- The demo gains Customer promises, a document checked last month and this month so Costs shows both, a limit set $5 above this month, and an open reset link for the viewer; app/README.md says how to try them
- Migrations 0019 and 0020 add the monthly cap, reset links, a failure mark on a team's key and an index for the month's sums. They are not on Supabase yet: that needs the owner's yes before any release

Phase 4 is built on its branch, merged into develop in #52. The checks pass on this computer. Not released.

- A document can have an owner. The team owner, or its creator while they can read it, names one and turns sign-off on or off with a reason, on the document's Owner page; every reader sees who owns it — [Gated Documents And Overrides](../.idea/epics/Gated%20Documents%20And%20Overrides.md), [ADR-0037](../.idea/decisions/ADR-0037%20Document%20Owners%20Sign-Off%20And%20Overrides.md)
- With sign-off on, an agreed change, the team owner's own edit and a settled clash wait for the owner, who approves or turns them down with a reason the author reads. Every reader sees whom a change waits for and since when, and the Dashboard lists the decisions waiting for you; assistants answer through `respond` with the person's own words — [Gated Documents And Overrides](../.idea/epics/Gated%20Documents%20And%20Overrides.md)
- The document owner, the team owner or anyone given the override permission can make a change official over objections, with a reason every reader sees in History, and everyone asked is told. On a document with sign-off, someone else's override waits for the owner. Overriding stays on the web — [Gated Documents And Overrides](../.idea/epics/Gated%20Documents%20And%20Overrides.md)
- The document owner settles a clash on their document, and breaks a tie, with a reason everyone sees — [Gated Documents And Overrides](../.idea/epics/Gated%20Documents%20And%20Overrides.md)
- Anyone who can edit can ask to reopen an approved line: its record comes first, then new words and a reason, and the ask goes through a round like any change, naming the entry it questions. Assistants do the same through `request_reopen` — [Reopening Approved Lines](../.idea/epics/Reopening%20Approved%20Lines.md), [ADR-0038](../.idea/decisions/ADR-0038%20Reopening%20Freshness%20And%20Draft%20Warnings.md)
- Each document has a freshness window, 90 days unless changed. Once a step passes it, the scheduled job asks one person, the last editor first, to confirm or update it, on the Fresh page or through `confirm_section`, and the answer goes in the record — [Freshness And Draft Warnings](../.idea/epics/Freshness%20And%20Draft%20Warnings.md)
- A draft remembers the text it started from. Its author is told when a change to one of its steps is sent in or made official, without the draft being read, and a stale draft lists what became official since and is put on the new version with a choice for each step both changed — [Freshness And Draft Warnings](../.idea/epics/Freshness%20And%20Draft%20Warnings.md)
- The demo gains Fay, a line approved in December to reopen, a document with sign-off that has a change waiting for its owner and one sent back, an overtaken draft and steps past their time; app/README.md says how to try them
- Migrations 0017 and 0018 add owners, sign-off, freshness windows and a draft's starting point. They are not on Supabase yet: that needs the owner's yes before any release

## 2026-12-19

Phase 3 is built on its branch, merged into develop in #50. The checks pass on this computer. Not released.

- A person makes personal keys on the Account page, each shown once and kept only as a fingerprint, and withdraws them; a key does nothing its person cannot, is checked on every request and limited in how often — [Agent Access](../.idea/epics/Agent%20Access.md), [ADR-0034](../.idea/decisions/ADR-0034%20Assistants%20Work%20Through%20Personal%20Keys.md)
- An assistant works through Kairan's tools at /mcp: it reads a document and a line's reasons, drafts, sends in, sees what waits, and answers only with the person's own words, which are refused when they are anything it could have read. One scenario through the pages and through the tools leaves the same record — [Kairan Tools For Agents](../.idea/epics/Kairan%20Tools%20For%20Agents.md)
- Work done through a key is recorded as the person, and History names the key to every reader; what the person told their assistant is shown only to them — [Agent Access](../.idea/epics/Agent%20Access.md)
- Everything others can see on a document makes a notice for whoever can see it, what needs them first; the Dashboard lists them and an open page shows a new one within seconds, with no reload — [Live Notices](../.idea/epics/Live%20Notices.md), [ADR-0035](../.idea/decisions/ADR-0035%20Live%20Notices%20And%20Email%20On%20A%20Laptop.md)
- A small helper tells a person's open Claude Code session about new notices as quoted words, never as instructions, and catches up after a drop; the Account page says how to add it — [Notices In The Assistant](../.idea/epics/Notices%20In%20The%20Assistant.md)
- When nobody picks a notice up for 15 minutes it is emailed once, with a reminder six hours before a deadline; each kind can be turned off or moved to a daily summary, apart from what needs an answer. On a computer an outbox page stands in for the email service — [Email When Nobody Is Listening](../.idea/epics/Email%20When%20Nobody%20Is%20Listening.md)
- Live signals for the published site are written for Supabase Realtime and switched off until the owner picks the signing key and the test on Supabase passes — [ADR-0036](../.idea/decisions/ADR-0036%20Published%20Live%20Signals%20Through%20Supabase%20Realtime.md)
- Migrations 0015 and 0016 add keys, notices and their settings. They are not on Supabase yet: that needs the owner's yes before any release

Phase 2 is built on its branch, merged into develop in #48. The checks pass on this computer. Not released.

- Every change is checked for clashes in the background: one sent for approval, one made official at once and the owner's own edit. On a computer the free practice checker does it, and says so; nothing waits on it, and with the checker off each change says it was not checked — [Clash Check On Submit](../.idea/epics/Clash%20Check%20On%20Submit.md), [ADR-0031](../.idea/decisions/ADR-0031%20How%20The%20Clash%20Checker%20Is%20Picked.md)
- A clash the checker finds shows both sides' words and reasons to every reader; each side keeps theirs, accepts the other's, proposes something else or says it is not a clash, with a reason everyone sees — [Settling A Clash](../.idea/epics/Settling%20A%20Clash.md), [ADR-0032](../.idea/decisions/ADR-0032%20Settling%20Clashes%20The%20Checker%20Finds.md)
- A clash with an official line asks that line's last editor, whose answer opens a draft of their own: the checker never changes official text. Ties go to the team owner, or with no owner to the document's creator, with a reason — [Settling A Clash](../.idea/epics/Settling%20A%20Clash.md)
- A wording finding comes with one suggested text, which its author takes, edits or ignores; a finished round offers a wording pass as a draft; either side can ask for a combined version — [Wording And Combined Versions](../.idea/epics/Wording%20And%20Combined%20Versions.md)
- Every message relayed and every reply is in the record, in History and in each line's story — [Settling A Clash](../.idea/epics/Settling%20A%20Clash.md)
- The local demo has a "Day one handover" to try the checker on
- The document page's scripts stay at 78.7 KB of 80: the clash parts load only on documents that have them
- Migration 0014 adds the checker's waiting line and what it finds. It is not on Supabase yet: that needs the owner's yes before any release

Phase 1 is finished on its branch, merged into develop in #47. The checks pass on this computer for its code at 03632db. Not released.

- Archiving: whoever may delete a document archives it; it leaves every list, keeps its record, and is brought back from the Archived page — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md), [ADR-0029](../.idea/decisions/ADR-0029%20Archiving%20A%20Document.md)
- Every deadline shows in the reader's own time zone, taken from their browser, with or without scripts — [Approval Rounds](../.idea/epics/Approval%20Rounds.md), [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md), [ADR-0030](../.idea/decisions/ADR-0030%20The%20Reader's%20Time%20Zone%20Comes%20From%20Their%20Browser.md)
- Each line of an official document has a "Why?" that opens its story in plain sentences, oldest first, silent answers included — [Decision Record Beside The Document](../.idea/epics/Decision%20Record%20Beside%20The%20Document.md)
- The record now says where each step goes, so replaying it rebuilds the official document exactly, proven on 100 random sequences; History lists steps in that order — [Decision Record Beside The Document](../.idea/epics/Decision%20Record%20Beside%20The%20Document.md), [ADR-0028](../.idea/decisions/ADR-0028%20The%20Record%20Says%20Where%20Each%20Step%20Goes.md)
- Every action is proven, permission by permission, to work with it, be refused without it, and show outsiders nothing, and to record who, when, where, before, after and why — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md), [Decision Record Beside The Document](../.idea/epics/Decision%20Record%20Beside%20The%20Document.md)
- A department, or the whole team, downloads as a zip that opens as an Obsidian vault with every link working; a very large team is told plainly when it is too big — [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- A draft that looks finished offers once to be submitted; the editor works with a keyboard alone and on a phone; imports refuse bad files in plain words — [SOP Editor With Drafts](../.idea/epics/SOP%20Editor%20With%20Drafts.md)
- The Team page lists the personal invites sent and withdraws them — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- On a phone the activity panel opens as a sheet from the bottom — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- On a phone, a long role name no longer pushes a member's Remove button off the Team page — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- A browser test plays three people from sign-up to an official SOP: one agrees, one objects, one never answers
- The document page loads less: 79.6 KB of scripts and 76.4 ms on the server at p95 with 100 steps, 20 members and 5,000 entries
- Migration 0013 adds where each step goes to the record. It is not on Supabase yet: that needs the owner's yes before any release

## 2026-12-18

Merged into develop through pull requests #41 to #43. The checks pass on this computer for develop at c5b3cf5, the same app files as 4edada1. Not released.

- A change still waiting goes back to its author when the team owner removes them or they delete their account, and never becomes official without them; History says why — [Approval Rounds](../.idea/epics/Approval%20Rounds.md), [ADR-0026](../.idea/decisions/ADR-0026%20A%20Waiting%20Change%20Goes%20Back%20When%20Its%20Author%20Leaves.md)
- GitHub checks pull requests that change the app again, within GitHub Free's allowance, and skips those that change only notes; it runs none until the account's billing hold is cleared. The pre-push checks stay — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md), [ADR-0027](../.idea/decisions/ADR-0027%20App%20Checks%20On%20GitHub%20For%20Code%20Pull%20Requests.md)

## 2026-12-17

Merged into develop through pull requests #10 to #39, on 16 and 17 December. The checks pass on this computer for develop at 65968fe; GitHub's last passed at 481259b, before ADR-0025 took them off GitHub. Not released.

- Downloads as Markdown, a web page, PDF or Word, in Kairan's style or plain, and a calmer documents list with a search — [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- New documents save themselves as private drafts, and Word, PDF, web page, Markdown and text files import as drafts, a taken title numbered 2.0, 3.0…, even one another document gave up in a rename — [SOP Editor With Drafts](../.idea/epics/SOP%20Editor%20With%20Drafts.md)
- The new-document drawer shows who will see it, as the document then does — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- A panel beside each document with Pending, Conflicts and History, every change shown old against new; it widens, folds away and opens as a page of its own — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- The team owner edits a document and its title in place, official at once and recorded as theirs; links written with an old title still lead to it — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md), [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- Approval the team owner switches on for a department or the whole team: a change waits 48 hours for answers, silence counts as agreeing, more than half objecting sends it back, and the Dashboard lists what waits for you — [Approval Rounds](../.idea/epics/Approval%20Rounds.md)
- Two waiting changes to the same step are settled under Conflicts: keep yours, accept the other's or write a combined version, and the team owner settles a tie — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- Calmer Dashboard, Account and Team pages, like the documents list; no task in the plan
- On the Account page, each as a row that opens a sheet: change your password, which signs out your other browsers; delete your account in a red Danger zone, once you are alone in your team if you own it; and, for the team owner, the team's own AI key from Anthropic, OpenAI, Google, Mistral, xAI or DeepSeek, which nothing uses yet — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md), [Own AI Key Per Workspace](../.idea/epics/Own%20AI%20Key%20Per%20Workspace.md)
- Each browser in the tests has its own preview server and database; no task in the plan
- On Supabase, each with the owner's yes: migration 0008 (approval) on 2026-12-16; on 2026-12-17, 0009 (Conflicts, four new empty columns), 0010 (the mark on a deleted account, and the team key's table) and 0011 (the key's company, one of the six). Checked there afterwards: 12 migrations recorded, no key saved
- The checks run before each push on this computer, no longer on GitHub, and a test left marked `.only` now fails them; no task in the plan — [ADR-0025](../.idea/decisions/ADR-0025%20Checks%20Run%20Before%20Each%20Push%20Not%20On%20GitHub.md)

## 2026-12-16

Merged into develop through pull requests #3 to #9, each checked on GitHub and on this computer. Not released.

- Sign-in with recovery codes, and wrong passwords slowed down; a spinner while sign-in waits — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- Teams, roles built from permissions, invite links, and removing members — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- Departments, documents placed in them, direct shares, and who can reach each document — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- Choosing who sees a new document while creating it, with invites to outsiders — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- Markdown documents with a private-draft editor, a review before submitting, one house style, and the toolbar and `[[` suggestions — [SOP Editor With Drafts](../.idea/epics/SOP%20Editor%20With%20Drafts.md)
- Titles unique within a team — [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- GitHub now runs the checks on every push and pull request — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)

## 2026-12-15

- The `/management` dashboard is built, development only: it answers 404 on the published site. An earlier line said it was put off until Phase 1; the app's Tailwind theme (ADR-0011) gave it what it needed, so it is now built from that theme. It reads `state.json` and `board.db`, and the contract check and the derivation tests pass.

- The first page: an example procedure read from a real database — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)
- A record of why that nobody can change or delete — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)
- The scheduled job and the background job — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)
- 72 labelled disagreements to score the clash checker with, and the command that scores it, not yet run on a model — [Clash Judgement Spike](../.idea/epics/Clash%20Judgement%20Spike.md)
