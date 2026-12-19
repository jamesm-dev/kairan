import { describe, expect, it } from 'vitest';
import { kairanLink, LinkError } from './link.ts';

describe('the link to Kairan', () => {
	it('sends a key only over https, or to this very computer', () => {
		for (const ok of [
			'https://kairan.example',
			'http://localhost:5173',
			'http://127.0.0.1:5173',
			'http://[::1]:5173'
		])
			expect(() => kairanLink(ok, 'a key that is long enough')).not.toThrow();
		for (const bad of [
			'http://kairan.example',
			'http://192.168.1.20:5173',
			'ftp://localhost',
			'not an address'
		]) {
			let thrown: unknown;
			try {
				kairanLink(bad, 'a key that is long enough');
			} catch (error) {
				thrown = error;
			}
			expect(thrown, bad).toBeInstanceOf(LinkError);
			expect(String((thrown as Error).message)).not.toContain('a key that is long enough');
		}
	});

	it('reads Retry-After from a 429, and gives no key to anything but the Authorization header', async () => {
		let seen: Request | null = null;
		const fetcher = ((input: string, init: RequestInit) => {
			seen = new Request(input, init);
			return Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '7' } }));
		}) as unknown as typeof fetch;
		const link = kairanLink('http://localhost:5173', 'the key words', fetcher);
		const error = await link.updates(undefined).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(LinkError);
		expect((error as LinkError).status).toBe(429);
		expect((error as LinkError).retryAfter).toBe(7);
		expect(String((error as LinkError).message)).not.toContain('the key words');
		expect(seen!.url).not.toContain('the key words');
		expect(seen!.headers.get('authorization')).toBe('Bearer the key words');
		// A redirect is refused, never followed with the key.
		expect(seen!.redirect).toBe('error');
	});

	it('refuses a redirect on the stream too', async () => {
		let seen: Request | null = null;
		const fetcher = ((input: string, init: RequestInit) => {
			seen = new Request(input, init);
			return Promise.resolve(new Response('', { status: 401 }));
		}) as unknown as typeof fetch;
		const link = kairanLink('http://localhost:5173', 'the key words', fetcher);
		const error = await link
			.watch({ onOpen: () => {}, onSignal: () => {} }, new AbortController().signal)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(LinkError);
		expect(seen!.method).toBe('GET');
		expect(seen!.redirect).toBe('error');
	});
});
