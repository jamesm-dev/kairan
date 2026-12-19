import { describe, expect, it, vi } from 'vitest';
import { lazy } from './parts.ts';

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
