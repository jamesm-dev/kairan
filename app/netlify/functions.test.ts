import { readdirSync, readFileSync } from 'node:fs';
import { checkBackground as drainFor } from '#lib/server/checks/runner.ts';
import { DAY_3, world } from '#lib/server/checks/world.fixture.ts';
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

	it('send the live signals they cause on their own connection, and wait for them before they end (TSK-B3DBC5)', () => {
		for (const name of ['tick.ts', 'check-background.ts']) {
			const text = readFileSync(new URL(`./functions/${name}`, import.meta.url), 'utf8');
			expect(text, name).toContain("from '#lib/server/live/supabase.ts'");
			expect(text, name).toMatch(
				/withLiveSignals\(\s*openPostgres\(required\('DATABASE_URL'\)\),\s*process\.env/
			);
		}
	});

	it('refuse a stranger before touching the database, and say what setting is missing', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubEnv('JOB_SECRET', 'a test secret that is long enough to lock with');
		vi.stubEnv('DATABASE_URL', '');
		const call = (authorization: string) =>
			checkBackground(
				new Request('https://kairan.example', { method: 'POST', headers: { authorization } })
			);
		await call('Bearer guess');
		expect(warn).toHaveBeenCalledOnce();
		await expect(call('Bearer a test secret that is long enough to lock with')).rejects.toThrow(
			'DATABASE_URL is not set.'
		);
		await expect(tick()).rejects.toThrow('DATABASE_URL is not set.');
	});

	it("drains the clash check's waiting line for the secret, and for nobody else", async () => {
		const w = await world();
		try {
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			let opened = 0;
			const open = () => {
				opened += 1;
				return { db: w.db, close: () => Promise.resolve() };
			};
			const env = {
				JOB_SECRET: 'a test secret that is long enough to lock with',
				MEDIATOR: 'practice'
			};
			const call = (authorization: string | null) =>
				drainFor(
					new Request('https://kairan.example', {
						method: 'POST',
						headers: authorization ? { authorization } : {}
					}),
					{ env, open, clock: () => w.at(1) }
				);
			await call(null);
			await call('Bearer guess');
			// Refused before the database is touched, and the line is as it was.
			expect(opened).toBe(0);
			expect(warn).toHaveBeenCalledTimes(2);
			expect((await w.entries())[0]).toMatchObject({ status: 'waiting' });
			await call('Bearer a test secret that is long enough to lock with');
			expect(opened).toBe(1);
			expect((await w.entries())[0]).toMatchObject({ status: 'done', checker: 'practice' });
		} finally {
			await w.opened.close();
		}
	});
});
