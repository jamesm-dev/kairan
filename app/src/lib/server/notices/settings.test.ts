import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KINDS } from '#lib/notices.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { noticeSetting } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { shops } from '#lib/server/rounds/shop.fixture.ts';
import {
	changeSetting,
	DAILY_LOCK,
	EMAIL_LOCK,
	overviewOf,
	settingsOf,
	SettingRefused
} from './settings.ts';

describe('TSK-2A0386 TSK-FAADCB the notice settings service', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
	});
	afterAll(() => opened.close());
	const { person } = shops(db);

	it('starts with every kind live and with email, and shows what is locked and why', async () => {
		const ana = await person();
		const all = await settingsOf(db(), ana);
		expect(all.map((s) => s.kind)).toEqual([...KINDS]);
		expect(all.every((s) => !s.daily && s.email)).toBe(true);
		const locked = (kind: string) => all.find((s) => s.kind === kind)!;
		expect(locked('needs_answer')).toMatchObject({
			dailyLocked: DAILY_LOCK,
			emailLocked: EMAIL_LOCK
		});
		expect(locked('clash_with_yours')).toMatchObject({
			dailyLocked: DAILY_LOCK,
			emailLocked: null
		});
		expect(locked('submitted')).toMatchObject({ dailyLocked: null, emailLocked: null });
	});

	it('saves each choice apart and leaves the other as it was', async () => {
		const ana = await person();
		expect(await changeSetting(db(), ana, 'submitted', { daily: true })).toMatchObject({
			daily: true,
			email: true
		});
		expect(await changeSetting(db(), ana, 'submitted', { email: false })).toMatchObject({
			daily: true,
			email: false
		});
		expect(await changeSetting(db(), ana, 'submitted', { daily: false })).toMatchObject({
			daily: false,
			email: false
		});
		// Another person's choices are their own.
		const ben = await person();
		expect((await settingsOf(db(), ben)).find((s) => s.kind === 'submitted')).toMatchObject({
			daily: false,
			email: true
		});
	});

	it('refuses a locked choice, in words, and saves nothing', async () => {
		const ana = await person();
		await expect(changeSetting(db(), ana, 'needs_answer', { daily: true })).rejects.toThrow(
			new SettingRefused(DAILY_LOCK)
		);
		await expect(changeSetting(db(), ana, 'clash_with_yours', { daily: true })).rejects.toThrow(
			SettingRefused
		);
		await expect(changeSetting(db(), ana, 'needs_answer', { email: false })).rejects.toThrow(
			new SettingRefused(EMAIL_LOCK)
		);
		// One fine and one locked choice together: nothing is saved.
		await expect(
			changeSetting(db(), ana, 'needs_answer', { daily: true, email: true })
		).rejects.toThrow(SettingRefused);
		await expect(changeSetting(db(), ana, 'nonsense', { email: false })).rejects.toThrow(
			SettingRefused
		);
		expect(await db().select().from(noticeSetting).where(eq(noticeSetting.accountId, ana))).toEqual(
			[]
		);
		// A choice that keeps the lock is fine.
		expect(await changeSetting(db(), ana, 'needs_answer', { email: true })).toMatchObject({
			email: true,
			daily: false
		});
	});

	it('counts the choices for the account page, and email only where it can be sent', async () => {
		const ana = await person();
		expect(overviewOf(await settingsOf(db(), ana))).toEqual({
			live: 15,
			daily: 0,
			emailed: 6,
			emailable: 6
		});
		await changeSetting(db(), ana, 'submitted', { daily: true });
		await changeSetting(db(), ana, 'document', { daily: true });
		await changeSetting(db(), ana, 'clash_with_yours', { email: false });
		// A kind that never emails is not counted, whatever its stored box says.
		await changeSetting(db(), ana, 'update', { email: false });
		expect(overviewOf(await settingsOf(db(), ana))).toEqual({
			live: 13,
			daily: 2,
			emailed: 5,
			emailable: 6
		});
	});

	it('is backed by the table: a locked choice cannot be written around the service', async () => {
		const ana = await person();
		await expect(
			db().insert(noticeSetting).values({ accountId: ana, kind: 'needs_answer', daily: true })
		).rejects.toThrow();
		await expect(
			db().insert(noticeSetting).values({ accountId: ana, kind: 'needs_answer', email: false })
		).rejects.toThrow();
	});
});
