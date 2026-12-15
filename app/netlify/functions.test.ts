import { readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import checkBackground, { config as checkConfig } from './functions/check-background.ts';
import tick, { config as tickConfig } from './functions/tick.ts';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe('TSK-B7262A the Netlify functions', () => {
	it('are the two there should be, one on a schedule and one in the background', () => {
		// Every file in this folder becomes a public address, so a stray one matters.
		expect(readdirSync(new URL('./functions', import.meta.url)).sort()).toEqual([
			'check-background.ts',
			'tick.ts'
		]);
		expect(tickConfig).toEqual({ schedule: '*/15 * * * *' });
		expect(checkConfig).toEqual({ background: true });
	});

	it('refuse a stranger before touching the database, and say what setting is missing', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubEnv('JOB_SECRET', 'long-random');
		vi.stubEnv('DATABASE_URL', '');
		const call = (authorization: string) =>
			checkBackground(
				new Request('https://kairan.example', { method: 'POST', headers: { authorization } })
			);
		await call('Bearer guess');
		expect(warn).toHaveBeenCalledOnce();
		await expect(call('Bearer long-random')).rejects.toThrow('DATABASE_URL is not set.');
		await expect(tick()).rejects.toThrow('DATABASE_URL is not set.');
	});
});
