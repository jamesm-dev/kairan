/**
 * TSK-6B9F1C, TSK-7FA0DF, TSK-56963D, TSK-2B288C: the email after 15 minutes, the reminder 6 hours before a
 * deadline, what the mail holds, and who sends it. Driven through the real services: a person submits a
 * change on a gated team, which asks the approvers.
 */
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openLocal } from '#lib/server/db/local.ts';
import { membership, notice, reminderSent, submission } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { setRounds } from '#lib/server/rounds/index.ts';
import { shops, T0, TEXT, type Shop } from '#lib/server/rounds/shop.fixture.ts';
import { changeSetting } from '#lib/server/notices/settings.ts';
import { MailRefused, mailerFor, type Mail, type Mailer } from './mailer.ts';
import { listOutbox, outboxMailer } from './outbox.ts';
import { emailRun, emailSweep, reminderSweep } from './sweep.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const STEP_WORDS = 'Count the till ZZ-STEP-WORDS-ZZ';
const REASON_WORDS = 'ZZ-REASON-WORDS-ZZ because Friday went wrong.';

describe('email and reminders', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	// A database of its own for each test: what one leaves would be emailed in the next.
	beforeEach(async () => {
		opened = await openLocal('memory://');
	});
	afterEach(() => opened.close());
	const { shop, submit, say, only, person } = shops(db);

	/** Ben (an editor) sends a change in on a gated team; the owner and Cat (an approver) are asked. */
	const asked = async (submitted = new Date()) => {
		const s = await shop(['Editor', 'Approver', 'Viewer']);
		await setRounds(db(), s.owner, s.id, { everyHours: 0, answerHours: 48 }, T0);
		await submit(
			s,
			s.people[0]!,
			TEXT.replace('Count the till', STEP_WORDS),
			REASON_WORDS,
			submitted
		);
		return {
			s,
			ben: s.people[0]!,
			cat: s.people[1]!,
			vi: s.people[2]!,
			owner: s.owner,
			at: submitted
		};
	};
	const addressOf = async (id: string) =>
		(await db().query.account.findFirst({ where: (a, { eq: is }) => is(a.id, id) }))!.email;
	const outbox = () => listOutbox(db());

	it('emails each person asked once, after 15 minutes and not before, and never twice', async () => {
		const t = await asked();
		const mailer = outboxMailer(db());
		expect(await emailSweep(db(), new Date(t.at.getTime() + 14 * MIN), mailer)).toMatchObject({
			sent: 0
		});
		const late = new Date(t.at.getTime() + 16 * MIN);
		expect(await emailSweep(db(), late, mailer)).toEqual({ sent: 2, failed: 0, refused: null });
		const to = (await outbox()).map((m) => m.toAddress).sort();
		expect(to).toEqual([await addressOf(t.cat), await addressOf(t.owner)].sort());
		// The author, the viewer and everyone else got nothing.
		expect(await emailSweep(db(), new Date(late.getTime() + MIN), mailer)).toMatchObject({
			sent: 0
		});
		expect(await outbox()).toHaveLength(2);
	});

	it('never holds step text or a reason, and links to the document and the settings', async () => {
		const t = await asked();
		await emailSweep(db(), new Date(t.at.getTime() + 16 * MIN), outboxMailer(db()), {
			base: 'https://k.example'
		});
		const mails = await outbox();
		expect(mails.length).toBeGreaterThan(0);
		for (const m of mails) {
			expect(JSON.stringify(m)).not.toMatch(/ZZ-STEP-WORDS-ZZ|ZZ-REASON-WORDS-ZZ/);
			expect(m.body).toContain('Shop rules');
			expect(m.body).toContain('needs your answer');
			expect(m.body).toContain('https://k.example/account/notices');
			expect(m.link).toBe(`https://k.example/documents/${t.s.id}`);
			expect(m.body).toContain(m.link);
		}
	});

	it('counts from when the notice was written, not from the entry clock', async () => {
		const t = await asked();
		// The entry's clock says years ago (a round closed late): the notice is still fresh.
		await db()
			.update(notice)
			.set({ at: new Date('2020-01-01T00:00:00Z') });
		const now = new Date(t.at.getTime() + 16 * MIN);
		expect(await emailSweep(db(), now, outboxMailer(db()))).toMatchObject({ sent: 2 });
		// And one written over a day ago is not worth an email now.
		const old = await asked();
		await db()
			.update(notice)
			.set({ createdAt: new Date(Date.now() - 25 * HOUR) });
		expect(
			await emailSweep(db(), new Date(old.at.getTime() + 16 * MIN), outboxMailer(db()))
		).toMatchObject({
			sent: 0
		});
	});

	it('does not email what was picked up or opened, in time', async () => {
		const t = await asked();
		await db().update(notice).set({ pickedUpAt: t.at }).where(eq(notice.accountId, t.cat));
		await emailSweep(db(), new Date(t.at.getTime() + 16 * MIN), outboxMailer(db()));
		expect((await outbox()).map((m) => m.toAddress)).toEqual([await addressOf(t.owner)]);
	});

	it('does not email a question that has been answered, or to someone who can no longer read', async () => {
		const t = await asked();
		await say(t.s, t.cat, 'agree', t.at);
		await db()
			.update(membership)
			.set({ removedAt: t.at })
			.where(and(eq(membership.accountId, t.owner)));
		await emailSweep(db(), new Date(t.at.getTime() + 16 * MIN), outboxMailer(db()));
		expect(await outbox()).toEqual([]);
	});

	it('leaves a kind the person turned off, but never "needs your answer"', async () => {
		const t = await asked();
		await expect(changeSetting(db(), t.cat, 'needs_answer', { email: false })).rejects.toThrow();
		// Cat's notice becomes "objected to yours", which still waits while the change is waiting.
		await db().update(notice).set({ kind: 'objected_to_yours' }).where(eq(notice.accountId, t.cat));
		await changeSetting(db(), t.cat, 'objected_to_yours', { email: false });
		const mailer = outboxMailer(db());
		const now = new Date(t.at.getTime() + 16 * MIN);
		await emailSweep(db(), now, mailer);
		expect((await outbox()).map((m) => m.toAddress)).toEqual([await addressOf(t.owner)]);
		// The setting is what stopped it: turned back on, the same notice is emailed.
		await changeSetting(db(), t.cat, 'objected_to_yours', { email: true });
		await emailSweep(db(), new Date(now.getTime() + MIN), mailer);
		expect((await outbox()).map((m) => m.toAddress).sort()).toEqual(
			[await addressOf(t.cat), await addressOf(t.owner)].sort()
		);
	});

	it('emails an "objected to yours" notice only while it still waits on the person', async () => {
		const t = await asked();
		await db().update(notice).set({ kind: 'objected_to_yours' });
		const mailer = outboxMailer(db());
		const now = new Date(t.at.getTime() + 16 * MIN);
		// Everyone agrees before the 15 minutes are up: the change is settled, nothing waits.
		await say(t.s, t.cat, 'agree', t.at);
		await say(t.s, t.owner, 'agree', t.at);
		expect(await emailSweep(db(), now, mailer)).toMatchObject({ sent: 0 });
		expect(await outbox()).toEqual([]);
	});

	it('emails an "objected to yours" notice that still waits', async () => {
		const t = await asked();
		await db().update(notice).set({ kind: 'objected_to_yours' });
		expect(await emailSweep(db(), new Date(t.at.getTime() + 16 * MIN), outboxMailer(db()))).toEqual(
			{ sent: 2, failed: 0, refused: null }
		);
	});

	it('emails a "returned to you" notice only while the change is back and not handled', async () => {
		const t = await asked();
		await db().update(notice).set({ kind: 'returned_to_you' }).where(eq(notice.accountId, t.cat));
		const now = new Date(t.at.getTime() + 16 * MIN);
		const mailer = outboxMailer(db());
		// A minimal direct update stands in for a round that sent the change back: first already handled
		// (nothing waits, the owner's question is over too), then not handled (it waits on Cat).
		const change = await only(t.s);
		await db()
			.update(submission)
			.set({ status: 'back', handledAt: now })
			.where(eq(submission.id, change.id));
		expect(await emailSweep(db(), now, mailer)).toMatchObject({ sent: 0 });
		await db().update(submission).set({ handledAt: null }).where(eq(submission.id, change.id));
		expect(await emailSweep(db(), now, mailer)).toMatchObject({ sent: 1 });
		expect((await outbox()).map((m) => m.toAddress)).toEqual([await addressOf(t.cat)]);
	});

	it('does not email a question whose deadline has passed', async () => {
		const t = await asked();
		const change = await only(t.s);
		await db()
			.update(submission)
			.set({ deadline: new Date(t.at.getTime() + 10 * MIN) })
			.where(eq(submission.id, change.id));
		expect(
			await emailSweep(db(), new Date(t.at.getTime() + 16 * MIN), outboxMailer(db()))
		).toMatchObject({
			sent: 0
		});
		expect(await outbox()).toEqual([]);
	});

	it('sends one email to a person who has several things waiting', async () => {
		const t = await asked();
		const [first] = await db()
			.select()
			.from(notice)
			.where(and(eq(notice.accountId, t.cat), eq(notice.needsYou, true)));
		const { id, ...copy } = first!;
		void id;
		await db()
			.insert(notice)
			.values({ ...copy, kind: 'objected_to_yours' });
		await emailSweep(db(), new Date(t.at.getTime() + 16 * MIN), outboxMailer(db()));
		const forCat = (await outbox()).filter((m) => m.subject.includes('2 things'));
		expect(forCat).toHaveLength(1);
		expect((await outbox()).length).toBe(2);
	});

	it('does not email what the person moved to the daily summary until it was summarised, then counts from then', async () => {
		const t = await asked();
		await db().update(notice).set({ live: false }).where(eq(notice.accountId, t.cat));
		const mailer = outboxMailer(db());
		const now = new Date(t.at.getTime() + 16 * MIN);
		await emailSweep(db(), now, mailer);
		expect((await outbox()).map((m) => m.toAddress)).toEqual([await addressOf(t.owner)]);
		// Summarised a minute ago: the 15 minutes start then, not when it was written.
		await db()
			.update(notice)
			.set({ summarisedAt: new Date(t.at.getTime() + 20 * MIN) })
			.where(eq(notice.accountId, t.cat));
		expect(await emailSweep(db(), new Date(t.at.getTime() + 30 * MIN), mailer)).toMatchObject({
			sent: 0
		});
		expect(await emailSweep(db(), new Date(t.at.getTime() + 36 * MIN), mailer)).toMatchObject({
			sent: 1
		});
		expect((await outbox()).map((m) => m.toAddress).sort()).toEqual(
			[await addressOf(t.cat), await addressOf(t.owner)].sort()
		);
	});

	it("puts a person's notices and reminders in one email for the run", async () => {
		const t = await asked();
		// The owner has a notice waiting and, 43 hours on, a reminder too: the notice is old by then, so it
		// is moved to be fresh, as a second kind of news would be.
		const late = new Date(t.at.getTime() + 43 * HOUR);
		await db()
			.update(notice)
			.set({ createdAt: new Date(late.getTime() - 20 * MIN) });
		expect(await emailRun(db(), late, outboxMailer(db()))).toEqual({
			sent: 2,
			failed: 0,
			refused: null
		});
		const mails = await outbox();
		expect(mails).toHaveLength(2);
		for (const m of mails) {
			expect(m.subject).toBe('Kairan: 2 things are waiting for you');
			expect(m.body).toContain('needs your answer');
			expect(m.body).toContain('still waiting for your answer');
		}
		expect(await emailRun(db(), new Date(late.getTime() + MIN), outboxMailer(db()))).toMatchObject({
			sent: 0
		});
	});

	it('two runs at once send each email once', async () => {
		const t = await asked();
		const now = new Date(t.at.getTime() + 16 * MIN);
		const mailer = outboxMailer(db());
		await Promise.all([emailSweep(db(), now, mailer), emailSweep(db(), now, mailer)]);
		expect(await outbox()).toHaveLength(2);
	});

	it('a failed send is given back and tried again, and does not stop the others', async () => {
		const t = await asked();
		const catAddress = await addressOf(t.cat);
		const sent: Mail[] = [];
		const flaky: Mailer = {
			name: 'outbox',
			send: (mail) => {
				if (mail.to === catAddress) return Promise.reject(new Error('down'));
				sent.push(mail);
				return Promise.resolve();
			}
		};
		const now = new Date(t.at.getTime() + 16 * MIN);
		expect(await emailSweep(db(), now, flaky)).toEqual({ sent: 1, failed: 1, refused: null });
		expect(sent).toHaveLength(1);
		expect(await emailSweep(db(), now, outboxMailer(db()))).toMatchObject({ sent: 1 });
		expect((await outbox()).map((m) => m.toAddress)).toEqual([catAddress]);
	});

	it('a mailer that refuses stops the run in plain words and marks nothing', async () => {
		const t = await asked();
		const placeholder: Mailer = {
			name: 'outbox',
			send: () => Promise.reject(new MailRefused())
		};
		const now = new Date(t.at.getTime() + 16 * MIN);
		expect(await emailSweep(db(), now, placeholder)).toEqual({
			sent: 0,
			failed: 0,
			refused: 'The email service cannot send now.'
		});
		const marked = await db().select().from(notice).where(eq(notice.accountId, t.cat));
		expect(marked.every((n) => n.emailedAt === null)).toBe(true);
		// Once a service exists, nothing was lost.
		expect(await emailSweep(db(), now, outboxMailer(db()))).toMatchObject({ sent: 2 });
	});

	it('is chosen in one place: the outbox on a computer, Resend or nothing once published', () => {
		expect(mailerFor(db(), { hosted: false })?.name).toBe('outbox');
		expect(mailerFor(db(), { hosted: false, apiKey: 'x' })?.name).toBe('outbox');
		const from = 'Kairan <hello@mail.example>';
		expect(mailerFor(db(), { hosted: true, apiKey: 'test-key', from })?.name).toBe('resend');
		// A key with no sender address sends nothing, and never falls back to anything else.
		expect(mailerFor(db(), { hosted: true, apiKey: 'test-key' })).toBeNull();
		expect(mailerFor(db(), { hosted: true, apiKey: 'test-key', from: ' ' })).toBeNull();
		expect(mailerFor(db(), { hosted: true, apiKey: '  ', from })).toBeNull();
		expect(mailerFor(db(), { hosted: true })).toBeNull();
	});

	describe('reminders', () => {
		it('go 6 hours before the deadline to each person asked who has not answered, once', async () => {
			const t = await asked();
			const mailer = outboxMailer(db());
			// The deadline is 48 hours after the change went out.
			expect(await reminderSweep(db(), new Date(t.at.getTime() + 41 * HOUR), mailer)).toMatchObject(
				{
					sent: 0
				}
			);
			await say(t.s, t.cat, 'agree', t.at);
			const near = new Date(t.at.getTime() + 43 * HOUR);
			expect(await reminderSweep(db(), near, mailer)).toEqual({
				sent: 1,
				failed: 0,
				refused: null
			});
			const [mail] = await outbox();
			expect(mail?.toAddress).toBe(await addressOf(t.owner));
			expect(mail?.body).toContain('Answer by');
			expect(mail?.body).toMatch(/: still waiting for your answer/);
			expect(JSON.stringify(mail)).not.toMatch(/ZZ-STEP-WORDS-ZZ|ZZ-REASON-WORDS-ZZ/);
			expect(await db().select().from(reminderSent)).toHaveLength(1);
			expect(await reminderSweep(db(), new Date(near.getTime() + 15 * MIN), mailer)).toMatchObject({
				sent: 0
			});
			// Nothing after the deadline.
			expect(await reminderSweep(db(), new Date(t.at.getTime() + 49 * HOUR), mailer)).toMatchObject(
				{ sent: 0 }
			);
		});

		it('two runs at once send each reminder once', async () => {
			const t = await asked();
			const near = new Date(t.at.getTime() + 43 * HOUR);
			const mailer = outboxMailer(db());
			await Promise.all([reminderSweep(db(), near, mailer), reminderSweep(db(), near, mailer)]);
			expect(await outbox()).toHaveLength(2);
			expect(await db().select().from(reminderSent)).toHaveLength(2);
		});

		it('are not sent to someone who can no longer read the document, and are given back if sending fails', async () => {
			const t = await asked();
			const near = new Date(t.at.getTime() + 43 * HOUR);
			await db()
				.update(membership)
				.set({ removedAt: t.at })
				.where(eq(membership.accountId, t.owner));
			const fails: Mailer = { name: 'outbox', send: () => Promise.reject(new Error('down')) };
			expect(await reminderSweep(db(), near, fails)).toEqual({ sent: 0, failed: 1, refused: null });
			expect(await db().select().from(reminderSent)).toHaveLength(0);
			expect(await reminderSweep(db(), near, outboxMailer(db()))).toMatchObject({ sent: 1 });
			expect((await outbox()).map((m) => m.toAddress)).toEqual([await addressOf(t.cat)]);
		});
	});

	void person;
	void (null as unknown as Shop);
});
