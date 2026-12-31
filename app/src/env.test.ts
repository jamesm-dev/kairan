import { describe, expect, it } from 'vitest';
import { variables } from './env.ts';

type Result = { value?: unknown; issues?: { message: string }[] };
/** Runs a setting's own check, the way SvelteKit does. */
const check = (name: 'LIVE_SIGNING_KEY' | 'LIVE_WSS_URL', value: string | undefined): Result =>
	(
		variables as unknown as Record<
			string,
			{ schema: { '~standard': { validate: (v: unknown) => Result } } }
		>
	)[name]!.schema['~standard'].validate(value);

describe('TSK-B3DBC5 the live settings', () => {
	it('LIVE_SIGNING_KEY is unset, or at least 32 characters, and the error never repeats it', () => {
		expect(check('LIVE_SIGNING_KEY', undefined).issues).toBeUndefined();
		expect(check('LIVE_SIGNING_KEY', undefined).value).toBeUndefined();
		expect(check('LIVE_SIGNING_KEY', '  ').value).toBeUndefined();
		const long = 'a test secret that is long enough to lock with';
		expect(check('LIVE_SIGNING_KEY', ` ${long} `).value).toBe(long);
		const short = 'too short to trust';
		const refused = check('LIVE_SIGNING_KEY', short);
		expect(refused.issues?.[0]?.message).toBe('LIVE_SIGNING_KEY must be at least 32 characters.');
		expect(JSON.stringify(refused)).not.toContain(short);
	});

	it('LIVE_WSS_URL is unset, or starts with wss://', () => {
		expect(check('LIVE_WSS_URL', undefined).value).toBeUndefined();
		expect(check('LIVE_WSS_URL', 'wss://abcdefghijklmnopqrst.supabase.co').value).toBe(
			'wss://abcdefghijklmnopqrst.supabase.co'
		);
		for (const bad of ['ws://x.supabase.co', 'https://x.supabase.co', 'x.supabase.co'])
			expect(check('LIVE_WSS_URL', bad).issues?.[0]?.message).toBe(
				'LIVE_WSS_URL must start with wss://.'
			);
		// The same shape the policy accepts: a slip is an error at start-up, and never repeated.
		for (const slip of [
			'wss://abcdefghijklmnopqrst.supabase.co/',
			'wss://abcdefghijklmnopqrst.supabase.co/realtime/v1',
			'wss://evil.example'
		]) {
			const refused = check('LIVE_WSS_URL', slip);
			expect(refused.issues?.[0]?.message).toMatch(/^LIVE_WSS_URL must be exactly/);
			expect(JSON.stringify(refused)).not.toContain(slip);
		}
	});
});
