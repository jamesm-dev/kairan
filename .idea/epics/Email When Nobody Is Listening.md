---
title: Email When Nobody Is Listening
created: 2026-12-17
updated: 2026-12-21
tags: [epic, access]
status: in-progress
theme: People And Agents
phase: 3
sources: [Email Notifications]
---

# Email When Nobody Is Listening

## Outcome

Someone whose answer is needed, with no assistant or page picking up the notice, hears by email within 30 minutes, and once more 6 hours before the deadline.

## Acceptance criteria

- [ ] An email service and a sending address are chosen and set up; the service's key is a Netlify secret, listed in `.env.example` with an empty value (3 pts) ^tsk-2b288c
- [x] Email goes out through Resend with one idempotency key per email, so a retried run never sends twice; a refused key, an unverified domain or a spent quota stops the run and marks nobody emailed — verified by email/resend.test.ts, email/sweep.test.ts and jobs.test.ts, ec4391f (3 pts) ^tsk-ac9be6
- [x] A notice that needs an answer and is not picked up for 15 minutes (by an assistant, `get_updates` or an open page) is emailed by the next run of the scheduled job; each notice is emailed at most once, and only while the person can still see its document — verified by sweep.test.ts (15 minutes not picked up, emailed once, only while the document is still seen), jobs.test.ts and outbox.e2e.ts (the outbox stands in for the email service), 1c5f9a3 and 24eb413, 2026-12-19 (3 pts) ^tsk-6b9f1c
- [x] Six hours before a deadline, everyone asked who has not answered and can still see the document gets one reminder — verified by sweep.test.ts (one reminder six hours before a deadline, to whoever has not answered and still sees the document), 1c5f9a3, 2026-12-19 (2 pts) ^tsk-7fa0df
- [x] An email names who, which document, what kind and any deadline, with a link, and never holds the document's text — verified by email.test.ts (who, which document, what kind, any deadline, a link; never the text) and outbox.e2e.ts, 1c5f9a3, 2026-12-19 (1 pt) ^tsk-56963d
- [x] Each person can turn email off for each kind except "needs your answer", on the Account page, and every email links there — verified by settings.test.ts, account-notices.e2e.ts and outbox.e2e.ts (each kind but "needs your answer" can be turned off; every email links there), 1c5f9a3 and 573ff28, 2026-12-19 (2 pts) ^tsk-2a0386

## Approach

The scheduled job already runs every 15 minutes ([[ADR-0007 Deadlines Close On Schedule And On Read]]). Each run looks for notices from [[Live Notices]] that need an answer and that nobody has read for 15 minutes, and for deadlines 6 hours away, and sends one email each. See [[ADR-0024 Live Notices To People And Their Assistants]].

> [!note] Service chosen on 2026-12-21
> The owner chose Resend. Kairan has no domain yet, and Resend sends to other people only from a
> verified domain, so email waits for one; until then the outbox page stands in on a computer. See
> [[ADR-0043 Resend Email And OpenAI As Second AI Company]].

## Dependencies

- Blocked by: [[Live Notices]]
- Open: the sending address. Is kairanhq.com owned? ([[SPECS]] open questions)

> [!warning] Risks
> - Email that lands in spam is silence again: the sending domain needs its records set up, and the trial checks a few inboxes.
> - Only members get email. Someone removed from the team gets none, which is right: they no longer answer.

## Related

- Theme: [[People And Agents]]
- From: [[Email Notifications]]
- Phase: 3, in [[ROADMAP]]
- Decisions: [[ADR-0035 Live Notices And Email On A Laptop]] · [[ADR-0043 Resend Email And OpenAI As Second AI Company]]
