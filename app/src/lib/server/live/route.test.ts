import { describe, expect, it, vi } from 'vitest';

// Both settings are valid here, so the only reason left for a 404 is that the site is not published.
vi.mock('$app/env/private', () => ({
	LIVE_SIGNING_KEY: 'a test secret that is long enough to lock with',
	LIVE_WSS_URL: 'wss://abcdefghijklmnopqrst.supabase.co'
}));

const { POST } = await import('../../../routes/notices/pass/+server.ts');

describe('TSK-E4C688 the /notices/pass route as wired', () => {
	it('answers 404 when the site is not published, even with both settings and a signed-in person', async () => {
		const event = {
			request: new Request('http://localhost/notices/pass', { method: 'POST' }),
			locals: { account: { id: 'ana' } },
			getClientAddress: () => '203.0.113.1'
		};
		const response = await POST(event as unknown as Parameters<typeof POST>[0]);
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
	});
});
