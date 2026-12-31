import { describe, expect, it, vi } from 'vitest';
import type { ChecksShown } from '#lib/server/findings/shown.ts';
import type { DocumentPending } from '#lib/server/rounds/pending.ts';
import { lazy, loadParts, needsOwnerPanel } from './parts.ts';

describe('the code of a part a page shows', () => {
	it('is loaded once when it arrives', async () => {
		const load = vi.fn(() => Promise.resolve({ default: 'part' }));
		const wait = vi.fn(() => Promise.resolve());
		expect(await lazy(load, wait)).toBe('part');
		expect(load).toHaveBeenCalledTimes(1);
		expect(wait).not.toHaveBeenCalled();
	});

	it('waits out a visit to another page before trying again', async () => {
		const load = vi
			.fn<() => Promise<{ default: string }>>()
			.mockRejectedValueOnce(new TypeError('Importing a module script failed.'))
			.mockResolvedValueOnce({ default: 'part' });
		const wait = vi.fn(() => Promise.resolve());
		expect(await lazy(load, wait)).toBe('part');
		expect(wait).toHaveBeenCalledWith(10_000);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it('is the page’s error when it fails again', async () => {
		const load = vi.fn(() => Promise.reject(new TypeError('Importing a module script failed.')));
		await expect(lazy(load, () => Promise.resolve())).rejects.toThrow('Importing a module');
		expect(load).toHaveBeenCalledTimes(2);
	});
});

describe('TSK-828FA5 TSK-11AB03 the owner panel', () => {
	const none = { changes: [], lines: [], pass: false } as unknown as ChecksShown;
	const pending = (over: Partial<DocumentPending> = {}, mayDecide?: boolean) =>
		({
			waiting:
				mayDecide === undefined
					? []
					: [{ id: 'c', ownerWait: { who: 'Sam', you: mayDecide, mayDecide } }],
			overridable: [],
			clashes: [],
			gate: { gated: false },
			manages: false,
			...over
		}) as unknown as DocumentPending;
	const change = { id: 'o' } as DocumentPending['overridable'][number];

	it('is not loaded for a document with nothing for it', async () => {
		expect(needsOwnerPanel(pending())).toBe(false);
		expect((await loadParts(pending(), none)).OwnerPanel).toBeNull();
	});

	it('is not loaded for readers who only see a change wait for the owner', async () => {
		expect(needsOwnerPanel(pending({}, false))).toBe(false);
		expect((await loadParts(pending({}, false), none)).OwnerPanel).toBeNull();
	});

	it('is loaded for the one who decides what waits for the owner', async () => {
		expect(needsOwnerPanel(pending({}, true))).toBe(true);
		expect((await loadParts(pending({}, true), none)).OwnerPanel).not.toBeNull();
	});

	it('is loaded for the team owner where changes wait for agreement, but not on a page of one change', async () => {
		const rounds = pending({ gate: { gated: true } as DocumentPending['gate'], manages: true });
		expect((await loadParts(rounds, none)).OwnerPanel).not.toBeNull();
		expect((await loadParts(rounds, none, { lists: false })).OwnerPanel).toBeNull();
		// Not for everyone else, nor where nothing waits for agreement.
		const other = pending({ gate: { gated: true } as DocumentPending['gate'] });
		expect((await loadParts(other, none)).OwnerPanel).toBeNull();
		expect((await loadParts(pending({ manages: true }), none)).OwnerPanel).toBeNull();
	});

	it('is loaded for someone who may override a change', async () => {
		const over = pending({ overridable: [change] });
		expect(needsOwnerPanel(over)).toBe(true);
		expect((await loadParts(over, none)).OwnerPanel).not.toBeNull();
	});
});
