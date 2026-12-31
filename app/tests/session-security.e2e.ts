import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';

const DEMO = { email: 'demo@kairan.test', password: 'demo-password' };
const COOKIE = 'kairan_session';
const DAY = 24 * 60 * 60 * 1000;

/** SvelteKit refuses a form POST whose origin is not the site's own. */
const origin = (baseURL: string | undefined) => new URL(baseURL ?? 'http://localhost').origin;

const setCookies = (response: APIResponse) =>
	response
		.headersArray()
		.filter((h) => h.name.toLowerCase() === 'set-cookie')
		.map((h) => h.value);

/** The session cookie a response sets, or undefined. */
const sessionCookie = (response: APIResponse) =>
	setCookies(response).find((c) => c.startsWith(`${COOKIE}=`));

const tokenOf = (cookie: string | undefined) =>
	cookie?.split(';')[0]?.slice(COOKIE.length + 1) ?? '';

function post(
	request: APIRequestContext,
	path: string,
	form: Record<string, string>,
	from: string
) {
	// `accept: text/html` makes this the plain form post a browser sends. Without it SvelteKit takes the
	// post for a script's and answers 200 with the outcome as JSON, even for a redirect.
	return request.post(path, {
		form,
		headers: { origin: from, accept: 'text/html' },
		maxRedirects: 0
	});
}

const signInWith = (
	request: APIRequestContext,
	from: string,
	email = DEMO.email,
	password = DEMO.password
) => post(request, '/signin?/password', { email, password }, from);

test('TSK-186C54 the session cookie is HttpOnly, SameSite=Lax, for the whole site, and lasts 30 days', async ({
	request,
	baseURL
}) => {
	const response = await signInWith(request, origin(baseURL));
	expect(response.status()).toBe(303);
	const cookie = sessionCookie(response);
	expect(cookie).toBeTruthy();
	expect(cookie).toMatch(/HttpOnly/i);
	expect(cookie).toMatch(/SameSite=Lax/i);
	expect(cookie).toMatch(/Path=\//i);
	const expires = /Expires=([^;]+)/i.exec(cookie ?? '')?.[1];
	const days = (new Date(expires ?? '').getTime() - Date.now()) / DAY;
	expect(days).toBeGreaterThan(29);
	expect(days).toBeLessThan(31);
});

test('TSK-186C54 a signed-in page is never cached by a shared cache', async ({
	request,
	baseURL
}) => {
	await signInWith(request, origin(baseURL));
	const page = await request.get('/account', { maxRedirects: 0 });
	expect(page.status()).toBe(200);
	expect(page.headers()['cache-control']).toBe('private, no-store');
});

test('TSK-186C54 a cookie that matches no session is deleted, and the visitor is signed out', async ({
	playwright,
	baseURL
}) => {
	const stranger = await playwright.request.newContext({
		baseURL,
		extraHTTPHeaders: { cookie: `${COOKIE}=not-a-real-session` }
	});
	const page = await stranger.get('/signin', { maxRedirects: 0 });
	expect(page.status()).toBe(200);
	expect(await page.text()).toContain('Sign in or create an account');
	expect(sessionCookie(page)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
	const account = await stranger.get('/account', { maxRedirects: 0 });
	expect(account.status()).toBe(303);
	await stranger.dispose();
});

test('TSK-186C54 a form posted from another site is refused', async ({ request, baseURL }) => {
	const evil = 'https://evil.example';
	expect((await post(request, '/signout', { a: 'b' }, evil)).status()).toBe(403);
	expect((await signInWith(request, evil)).status()).toBe(403);
	// From the site itself, the same sign-in works.
	expect((await signInWith(request, origin(baseURL))).status()).toBe(303);
});

test('TSK-77818B wrong passwords answer 400, then 429 with plain words', async ({
	request,
	baseURL
}, info) => {
	const from = origin(baseURL);
	const email = `${info.project.name}-${Math.random().toString(36).slice(2, 10)}@example.test`;
	const password = 'correct horse battery';
	const made = await post(request, '/signin?/create', { email, password, confirm: password }, from);
	expect(made.status()).toBe(200);

	const statuses: number[] = [];
	let slowed = '';
	for (let i = 0; i < 8 && !slowed; i++) {
		const wrong = await signInWith(request, from, email, 'not the password');
		statuses.push(wrong.status());
		if (wrong.status() === 429) slowed = await wrong.text();
	}
	expect(statuses[0]).toBe(400);
	expect(statuses.at(-1)).toBe(429);
	expect(slowed).toContain('Too many tries');
});

test('TSK-186C54 signing in again ends the session the browser held before', async ({
	request,
	playwright,
	baseURL
}) => {
	const from = origin(baseURL);
	const first = tokenOf(sessionCookie(await signInWith(request, from)));
	expect(first).not.toBe('');
	// The same browser (same cookie jar) signs in again.
	const second = tokenOf(sessionCookie(await signInWith(request, from)));
	expect(second).not.toBe('');
	expect(second).not.toBe(first);

	const old = await playwright.request.newContext({
		baseURL,
		extraHTTPHeaders: { cookie: `${COOKIE}=${first}` }
	});
	expect((await old.get('/account', { maxRedirects: 0 })).status()).toBe(303);
	await old.dispose();
	expect((await request.get('/account', { maxRedirects: 0 })).status()).toBe(200);
});

test('TSK-186C54 signing in goes back to the page that asked, and only to a page on this site', async ({
	request,
	baseURL
}) => {
	const from = origin(baseURL);
	// SvelteKit writes its own redirects relative to the page ("./signin"), a path given as-is.
	const signed = await request.get('/documents?x=1', { maxRedirects: 0 });
	expect(signed.status()).toBe(303);
	expect(signed.headers()['location']).toMatch(/^\.?\/signin\?to=%2Fdocuments%3Fx%3D1$/);

	// The sign-in page carries the return path in its forms, and the recovery codes' Continue link uses
	// it: a path that leaves the site must never reach the page at all. Checked signed out, since a
	// signed-in visit to /signin goes straight on.
	const carried = async (to: string) => {
		const html = await (await request.get(`/signin?to=${encodeURIComponent(to)}`)).text();
		return [...html.matchAll(/name="to" value="([^"]*)"/g)].map((m) => m[1]);
	};
	expect(await carried('/documents')).toContain('/documents');
	for (const elsewhere of ['/.//evil.example', '/..//evil.example', '//evil.example'])
		expect(await carried(elsewhere), elsewhere).toEqual([]);

	const where = async (to: string) =>
		(await post(request, '/signin?/password', { ...DEMO, to }, from)).headers()['location'];
	expect(await where('/documents?x=1')).toBe('/documents?x=1');
	// Characters outside plain ASCII arrive encoded, never as raw bytes in the Location header.
	expect(await where('/documents?q=中')).toBe('/documents?q=%E4%B8%AD');
	for (const elsewhere of [
		'//evil.example',
		'/\\evil.example',
		'https://evil.example',
		'/\tevil',
		'/.//evil.example',
		'/..//evil.example',
		'/%2e//evil.example'
	]) {
		expect(await where(elsewhere), elsewhere).toMatch(/^\.?\/dashboard$/);
	}
});
