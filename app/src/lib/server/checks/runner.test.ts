/** TSK-F61FD0 how the worker is started: on a computer, and on the published site. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kick, setKicker } from './kick.ts';
import {
	checkBackground,
	depsFromEnv,
	postToBackground,
	registerPublishedRunner,
	settingOf,
	startLaptopRunner
} from './runner.ts';
import { DAY_3, practiceDeps, world } from './world.fixture.ts';
import { practiceMediator } from '../mediator/practice.ts';

afterEach(() => {
	setKicker(null);
	vi.restoreAllMocks();
});

describe('the laptop runner', () => {
	it('is not running until it is started: a kick does nothing', async () => {
		await expect(kick()).resolves.toBeUndefined();
	});

	it('drains in-process after a commit, and retries what is due later on its timer', async () => {
		const w = await world();
		let stop = () => {};
		try {
			let clock = w.at(1);
			let fail = true;
			const deps = practiceDeps({
				mediator: () => ({
					usage: () => ({ tokensIn: 0, tokensOut: 0 }),
					check: (input) =>
						fail ? Promise.reject(new Error('down')) : practiceMediator().check(input)
				})
			});
			stop = startLaptopRunner({
				db: () => Promise.resolve(w.db),
				deps: () => deps,
				clock: () => clock,
				everyMs: 25
			});
			// The submit commits, then kicks the runner; nobody waits for it.
			await w.submit(w.s, w.ben, DAY_3, 'Why.', w.at(1));
			await vi.waitFor(async () => {
				expect((await w.entries())[0]).toMatchObject({ status: 'waiting', tries: 1 });
			});
			// A minute later the timer picks it up again, with no kick.
			fail = false;
			clock = w.at(1.1);
			await vi.waitFor(async () => {
				expect((await w.entries())[0]).toMatchObject({ status: 'done', checker: 'practice' });
			});
			stop();
			await expect(kick()).resolves.toBeUndefined();
		} finally {
			stop();
			await w.opened.close();
		}
	});
});

describe('the published runner', () => {
	it('posts to the site’s own background function with the secret from its settings', async () => {
		const seen: { url: string; auth: string | null; method: string | undefined }[] = [];
		const fetcher = ((url: URL, init: RequestInit) => {
			seen.push({
				url: String(url),
				auth: new Headers(init.headers).get('authorization'),
				method: init.method
			});
			return Promise.resolve(new Response(null, { status: 202 }));
		}) as unknown as typeof fetch;
		registerPublishedRunner({
			url: 'https://kairan.example',
			secret: 'a test secret that is long enough to lock with',
			fetch: fetcher
		});
		await kick();
		expect(seen).toEqual([
			{
				url: 'https://kairan.example/.netlify/functions/check-background',
				auth: 'Bearer a test secret that is long enough to lock with',
				method: 'POST'
			}
		]);
	});

	it('survives a refusal, saying only one fixed line', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const fetcher = (() => Promise.resolve(new Response(null, { status: 401 }))) as typeof fetch;
		registerPublishedRunner({
			url: 'https://kairan.example',
			secret: 'a test secret that is long enough to lock with',
			fetch: fetcher
		});
		await expect(kick()).resolves.toBeUndefined();
		expect(log).toHaveBeenCalledOnce();
		expect(JSON.stringify(log.mock.calls)).not.toContain(
			'a test secret that is long enough to lock with'
		);
		await expect(
			postToBackground({ url: 'https://kairan.example', secret: 's', fetch: fetcher })
		).rejects.toThrow('answered 401');
	});
});

describe('the settings', () => {
	it('read MEDIATOR as one of three words, and never repeat anything else', () => {
		expect(settingOf(undefined)).toBeUndefined();
		expect(settingOf('  ')).toBeUndefined();
		for (const word of ['off', 'practice', 'claude'] as const) expect(settingOf(word)).toBe(word);
		expect(() => settingOf('Of-secret-value')).toThrow('MEDIATOR must be off, practice or claude.');
		try {
			settingOf('Of-secret-value');
		} catch (e) {
			expect(String(e)).not.toContain('secret-value');
		}
	});

	it('make the published worker’s deps from the environment, on Kairan’s key only', () => {
		const deps = depsFromEnv({
			MEDIATOR: 'claude',
			ANTHROPIC_API_KEY: ' k ',
			TEAM_KEY_SECRET: 'x'
		});
		expect(deps).toMatchObject({ hosted: true, setting: 'claude', ownerKey: 'k', lock: null });
		expect(depsFromEnv({}).setting).toBeUndefined();
	});
});

describe('the published background function', () => {
	it('logs one fixed line when the drain throws, and never the driver’s words', async () => {
		const secret = 'insert into submission values (the words somebody wrote)';
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const db = new Proxy(
			{},
			{
				get() {
					throw new Error(secret);
				}
			}
		);
		const close = vi.fn(() => Promise.resolve());
		await expect(
			checkBackground(
				new Request('http://x', {
					headers: { authorization: 'Bearer a test secret that is long enough to lock with' }
				}),
				{
					env: {
						JOB_SECRET: 'a test secret that is long enough to lock with',
						MEDIATOR: 'practice'
					},
					open: () => ({ db: db as never, close })
				}
			)
		).resolves.toBeUndefined();
		expect(close).toHaveBeenCalled();
		expect(log).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(log.mock.calls)).not.toContain('somebody');
	});
});
