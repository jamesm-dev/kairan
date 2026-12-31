/** TSK-F61FD0 a request waits, for a moment, for the start of the checker to leave. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kick, setKicker, settleKicks } from './kick.ts';

afterEach(() => {
	setKicker(null);
	vi.restoreAllMocks();
});

describe('settleKicks', () => {
	it('waits for a kick that is still on its way', async () => {
		let sent = false;
		setKicker(
			() =>
				new Promise<void>((resolve) =>
					setTimeout(() => {
						sent = true;
						resolve();
					}, 30)
				)
		);
		void kick();
		await settleKicks();
		expect(sent).toBe(true);
	});

	it('does nothing when nothing was kicked', async () => {
		await expect(settleKicks()).resolves.toBeUndefined();
	});

	it('does not wait longer than its bound, and does not reject', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		setKicker(() => new Promise<void>(() => {}));
		void kick();
		const began = Date.now();
		await expect(settleKicks(50)).resolves.toBeUndefined();
		expect(Date.now() - began).toBeLessThan(1_000);
	});

	it('does not reject when the kick fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		setKicker(() => Promise.reject(new Error('private words')));
		void kick();
		await expect(settleKicks()).resolves.toBeUndefined();
	});
});
