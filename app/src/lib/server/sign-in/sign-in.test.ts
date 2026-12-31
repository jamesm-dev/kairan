/**
 * TSK-35B451, TSK-1D4EB6, TSK-5C104C: coming back from Google or GitHub, against a stub server on 127.0.0.1 and
 * an in-process database. No real provider is ever called.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAccount, readSession, signIn, type Account } from '#lib/server/accounts/index.ts';
import { claimTry, counterKey, FREE_FAILURES_PER_CLIENT } from '#lib/server/accounts/slowdown.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { account, recoveryCode, session, signInLink } from '#lib/server/db/schema.ts';
import type { Opened } from '#lib/server/db/types.ts';
import { lockFrom } from '#lib/server/team/key.ts';
import { finishFlow, type Arrival } from './callback.ts';
import { identify } from './exchange.ts';
import {
	connectProvider,
	createThroughProvider,
	disconnectProvider,
	methodsOf,
	removeProviderLinks,
	setFirstPassword,
	signInThroughLink
} from './links.ts';
import type { Provider } from './providers.ts';
import { makeCode, standInEndpoints, tokenReply, userReply } from './stand-in.ts';
import { newFlow, sealFlow } from './state.ts';
import { startStub, type Stub } from './stub.fixture.ts';

const lock = lockFrom('a long enough phrase for the tests of the sign-in flow')!;
const T0 = new Date('2026-12-21T10:00:00Z');
const REDIRECT = (p: Provider) => `https://kairan.example/signin/${p}/callback`;
const CODE = 'a-one-time-code-from-the-provider';
const PASSWORD = 'a password of enough length';

describe('sign in with a provider', () => {
	let opened: Opened;
	let stub: Stub;
	let n = 0;
	const db = () => opened.db;
	beforeAll(async () => {
		opened = await openLocal('memory://');
		stub = await startStub();
	});
	afterAll(async () => {
		await stub.close();
		await opened.close();
	});
	afterEach(() => {
		stub.seen.length = 0;
		stub.refuseToken = false;
		vi.restoreAllMocks();
	});

	/** A fresh address each time, so tests share the database without sharing accounts. */
	const address = () => `person${++n}@example.com`;
	const signedUp = async (email = address()): Promise<Account> => {
		const made = await createAccount(
			db(),
			{ email, password: 'correct horse battery', confirm: 'correct horse battery' },
			T0,
			`client-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account;
	};

	/** Leaving for the provider: the cookie it would hold, and what the provider would send back. */
	const leave = (
		provider: Provider,
		kind: 'signin' | 'connect' = 'signin',
		accountId: string | null = null,
		to: string | null = null
	) => {
		const { flow } = newFlow({
			provider,
			kind,
			accountId,
			to,
			redirectUri: REDIRECT(provider),
			now: T0
		});
		const arrival: Arrival = {
			sealed: sealFlow(lock, flow),
			state: flow.state,
			code: CODE,
			denied: false
		};
		return { flow, arrival };
	};
	const come = (
		provider: Provider,
		arrival: Arrival,
		more: { signedInAs?: string | null; now?: Date; client?: string } = {}
	) =>
		finishFlow(
			db(),
			stub.config(provider),
			{
				lock,
				now: more.now ?? new Date(T0.getTime() + 60_000),
				client: more.client ?? `10.0.0.${++n}`,
				signedInAs: more.signedInAs ?? null
			},
			arrival
		);
	const identity = (email: string, sub = `g-${email}`) => {
		stub.who.google = { sub, email, email_verified: true };
		stub.who.github = { id: 100000 + n, emails: [{ email, primary: true, verified: true }] };
	};
	const linksOf = (accountId: string) =>
		db().select().from(signInLink).where(eq(signInLink.accountId, accountId));

	describe('TSK-35B451 what is asked of the provider', () => {
		it('sends the PKCE verifier with the code, the client’s own values and the JSON request GitHub needs', async () => {
			identity(address());
			const github = leave('github');
			const done = await come('github', github.arrival);
			expect(done.done).toBe('created');
			const [token, user, emails] = stub.seen;
			expect(Object.fromEntries(new URLSearchParams(token?.body))).toEqual({
				code: CODE,
				client_id: 'client-id-of-kairan',
				client_secret: 'stub-secret-1',
				redirect_uri: REDIRECT('github'),
				grant_type: 'authorization_code',
				code_verifier: github.flow.verifier
			});
			expect(token?.method).toBe('POST');
			expect(token?.headers.accept).toBe('application/json');
			// A provider elsewhere is not told Kairan's origin: only the stand-in, on the site itself, needs it.
			expect(token?.headers.origin).toBeUndefined();
			// The client secret travels in the body, never in the address.
			expect(token?.path).not.toContain('client-secret');
			for (const seen of [user, emails]) {
				expect(seen?.headers.authorization).toBe('Bearer stub-access-1');
				expect(seen?.headers.accept).toBe('application/vnd.github+json');
				expect(seen?.headers['x-github-api-version']).toBe('2026-03-10');
				expect(seen?.headers['user-agent']).toBe('kairan');
			}
		});

		it('sends the verifier to Google too, and reads userinfo with the token', async () => {
			identity(address());
			const google = leave('google');
			await come('google', google.arrival);
			expect(new URLSearchParams(stub.seen[0]?.body).get('code_verifier')).toBe(
				google.flow.verifier
			);
			expect(stub.seen[0]?.headers['content-type']).toBe('application/x-www-form-urlencoded');
			expect(stub.seen[1]?.path).toBe('/google/userinfo');
			expect(stub.seen[1]?.headers.authorization).toBe('Bearer stub-access-1');
		});

		it('refuses a Google email that is not verified, and makes no account', async () => {
			const email = address();
			for (const odd of [false, 'true', 1, undefined]) {
				stub.who.google = { sub: 'g-unverified', email, email_verified: odd };
				expect((await come('google', leave('google').arrival)).done).toBe('refused');
			}
			expect(await db().$count(account, eq(account.email, email))).toBe(0);
		});

		it('refuses a GitHub account with no verified primary email', async () => {
			const email = address();
			for (const emails of [
				[],
				[{ email, primary: true, verified: false }],
				[{ email, primary: false, verified: true }]
			]) {
				stub.who.github = { id: 777, emails };
				const done = await come('github', leave('github').arrival);
				expect(done.done).toBe('refused');
				if (done.done === 'refused') expect(done.message).toContain('verified primary email');
			}
			expect(await db().$count(account, eq(account.email, email))).toBe(0);
		});

		it('keys a GitHub account on its numeric id, never the email', async () => {
			const email = address();
			stub.who.github = { id: 9100, emails: [{ email, primary: true, verified: true }] };
			await come('github', leave('github').arrival);
			const [link] = await db().select().from(signInLink).where(eq(signInLink.email, email));
			expect(link).toMatchObject({ provider: 'github', subject: '9100' });
		});

		it('stops at a refused code, and at an answer that is not what a provider sends', async () => {
			identity(address());
			stub.refuseToken = true;
			expect((await come('google', leave('google').arrival)).done).toBe('refused');
			stub.refuseToken = false;
			const config = stub.config('google');
			const bad = await identify(
				{ ...config, endpoints: { ...config.endpoints, userinfo: `${stub.url}/nowhere` } },
				{ code: CODE, verifier: 'v', redirectUri: 'r' }
			);
			expect(bad).toEqual({ ok: false, reason: 'reply' });
		});

		it('gives up on a provider that does not answer in time', async () => {
			const never = (_url: string, init: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
				});
			vi.useFakeTimers();
			try {
				const pending = identify(
					stub.config('google'),
					{ code: CODE, verifier: 'v', redirectUri: 'r' },
					never
				);
				await vi.advanceTimersByTimeAsync(9000);
				expect(await pending).toEqual({ ok: false, reason: 'exchange' });
			} finally {
				vi.useRealTimers();
			}
		});

		it('stops reading an answer past 64 KB, and never reads the rest', async () => {
			let pulled = 0;
			// An answer with no end: it would never finish if it were read whole.
			const endless = () =>
				Promise.resolve(
					new Response(
						new ReadableStream<Uint8Array>({
							pull(controller) {
								pulled += 1;
								controller.enqueue(new Uint8Array(16 * 1024).fill(32));
							}
						})
					)
				);
			const got = await identify(
				stub.config('google'),
				{ code: CODE, verifier: 'v', redirectUri: 'r' },
				endless
			);
			expect(got).toEqual({ ok: false, reason: 'exchange' });
			expect(pulled).toBeLessThan(10);
		});
	});

	describe('TSK-35B451 state, cookie and flow', () => {
		it('refuses a state that is not the one this browser started with', async () => {
			identity(address());
			const { arrival } = leave('google');
			expect((await come('google', { ...arrival, state: 'somebody-elses-state' })).done).toBe(
				'refused'
			);
			expect((await come('google', { ...arrival, state: null })).done).toBe('refused');
			expect(stub.seen).toHaveLength(0);
		});

		it('refuses a missing, expired, forged or other-provider cookie, before asking the provider anything', async () => {
			identity(address());
			const { arrival } = leave('google');
			expect((await come('google', { ...arrival, sealed: undefined })).done).toBe('refused');
			const late = new Date(T0.getTime() + 11 * 60_000);
			expect((await come('google', arrival, { now: late })).done).toBe('refused');
			const middle = Math.floor(arrival.sealed!.length / 2);
			const flipped =
				arrival.sealed!.slice(0, middle) +
				(arrival.sealed![middle] === 'A' ? 'B' : 'A') +
				arrival.sealed!.slice(middle + 1);
			expect((await come('google', { ...arrival, sealed: flipped })).done).toBe('refused');
			// A cookie made for GitHub, with GitHub's state, does not finish a Google sign-in.
			const github = leave('github');
			expect((await come('google', github.arrival)).done).toBe('refused');
			expect(stub.seen).toHaveLength(0);
		});

		it('says so when the person said no at the provider', async () => {
			const { arrival } = leave('github');
			const done = await come('github', { ...arrival, code: null, denied: true });
			expect(done.done).toBe('refused');
			expect(stub.seen).toHaveLength(0);
		});

		it('finishes a connecting flow only for the account that started it, signed in', async () => {
			const person = await signedUp();
			const someoneElse = await signedUp();
			identity(address());
			const { arrival } = leave('google', 'connect', person.id);
			expect((await come('google', arrival, { signedInAs: null })).done).toBe('refused');
			expect((await come('google', arrival, { signedInAs: someoneElse.id })).done).toBe('refused');
			expect(stub.seen).toHaveLength(0);
			expect(await linksOf(person.id)).toHaveLength(0);
			expect((await come('google', arrival, { signedInAs: person.id })).done).toBe('connected');
			expect(await linksOf(person.id)).toHaveLength(1);
		});

		it('never lets a signing-in flow connect to the account signed in, nor a connecting flow sign someone in', async () => {
			const person = await signedUp();
			identity(address());
			// A signing-in cookie while signed in as `person`: it signs in as the provider's account and adds nothing to `person`.
			const done = await come('google', leave('google').arrival, { signedInAs: person.id });
			expect(done.done).toBe('created');
			if (done.done === 'created') expect(done.account.id).not.toBe(person.id);
			expect(await linksOf(person.id)).toHaveLength(0);
			// A connecting cookie with nobody signed in starts no session and makes no account.
			const before = await db().$count(account);
			expect((await come('google', leave('google', 'connect', person.id).arrival)).done).toBe(
				'refused'
			);
			expect(await db().$count(account)).toBe(before);
		});

		it('counts the client before asking the provider', async () => {
			identity(address());
			const client = `10.9.9.${++n}`;
			const key = counterKey('fail-client', client);
			for (let i = 0; i < FREE_FAILURES_PER_CLIENT + 10; i++)
				await claimTry(db(), key, FREE_FAILURES_PER_CLIENT, T0);
			const done = await come('google', leave('google').arrival, { client, now: T0 });
			expect(done.done).toBe('refused');
			if (done.done === 'refused') expect(done.message).toMatch(/^Too many tries/);
			expect(stub.seen).toHaveLength(0);
		});
	});

	describe('TSK-1D4EB6 a first sign-in', () => {
		it('makes an account with no password, ten recovery codes shown once, a link and a session', async () => {
			const email = address();
			identity(email, 'g-new-person');
			const done = await come(
				'google',
				leave('google', 'signin', null, '/invite/some-link').arrival
			);
			if (done.done !== 'created') throw new Error(`expected created, got ${done.done}`);
			expect(done.to).toBe('/invite/some-link');
			expect(done.recoveryCodes).toHaveLength(10);
			const [row] = await db().select().from(account).where(eq(account.email, email));
			expect(row?.passwordHash).toBe('');
			expect(await db().$count(recoveryCode, eq(recoveryCode.accountId, row!.id))).toBe(10);
			expect(await linksOf(row!.id)).toMatchObject([
				{ provider: 'google', subject: 'g-new-person', email }
			]);
			expect((await readSession(db(), done.session.token, T0))?.account.id).toBe(row!.id);
			// No password, so a password sign-in cannot reach it.
			const byPassword = await signIn(db(), { email, password: 'anything at all' }, T0, `c-${n}`);
			expect(byPassword.ok).toBe(false);
		});

		it('signs a linked account in again, without a second account or link', async () => {
			const email = address();
			identity(email, 'g-returning');
			const first = await come('google', leave('google').arrival);
			const second = await come('google', leave('google', 'signin', null, '/documents').arrival);
			if (first.done !== 'created' || second.done !== 'signed-in') throw new Error('unexpected');
			expect(second.account.id).toBe(first.account.id);
			expect(second.to).toBe('/documents');
			expect(await db().$count(account, eq(account.email, email))).toBe(1);
			expect(await linksOf(first.account.id)).toHaveLength(1);
		});

		it('gives each sign-in a session of its own', async () => {
			identity(address(), 'g-sessions');
			const first = await come('google', leave('google').arrival);
			const second = await come('google', leave('google').arrival);
			if (
				(first.done !== 'created' && first.done !== 'signed-in') ||
				(second.done !== 'created' && second.done !== 'signed-in')
			)
				throw new Error('not signed in');
			expect(first.session.token).not.toBe(second.session.token);
			expect(await db().$count(session, eq(session.accountId, first.account.id))).toBe(2);
		});

		it('does not make two accounts when the same person arrives twice at once', async () => {
			const email = address();
			const results = await Promise.all([
				createThroughProvider(db(), 'google', { subject: 'g-race', email }, T0),
				createThroughProvider(db(), 'google', { subject: 'g-race', email }, T0)
			]);
			expect(results.filter((r) => r.ok)).toHaveLength(1);
			expect(await db().$count(account, eq(account.email, email))).toBe(1);
			const same = and(eq(signInLink.provider, 'google'), eq(signInLink.subject, 'g-race'));
			expect(await db().$count(signInLink, same)).toBe(1);
		});
	});

	describe('TSK-5C104C an address that already has an account', () => {
		it('is never joined to the provider by itself: one nobody showed to own its email is offered to claim', async () => {
			const existing = await signedUp();
			identity(existing.email, 'g-someone-who-claims-it');
			const done = await come('google', leave('google', 'signin', null, '/documents').arrival);
			// A confirmation first (ADR-0049 rule 4): nothing is linked, signed in or changed yet.
			expect(done).toEqual({
				done: 'claim',
				identity: { subject: 'g-someone-who-claims-it', email: existing.email },
				to: '/documents'
			});
			expect(await linksOf(existing.id)).toHaveLength(0);
			const claimed = eq(signInLink.subject, 'g-someone-who-claims-it');
			expect(await db().$count(signInLink, claimed)).toBe(0);
			expect(await db().$count(session, eq(session.accountId, existing.id))).toBe(1);
			const [row] = await db().select().from(account).where(eq(account.id, existing.id));
			expect(row?.passwordHash.startsWith('scrypt$')).toBe(true);
			expect(row?.emailVerifiedAt).toBeNull();
			// The same for a different case of the same address.
			identity(existing.email.toUpperCase(), 'g-shouting');
			expect((await come('google', leave('google').arrival)).done).toBe('claim');
		});

		it('is refused, as before, once a provider has shown its email to be its own', async () => {
			// Made through GitHub: its email is shown.
			const email = address();
			identity(email, 'g-first');
			const made = await come('github', leave('github').arrival);
			if (made.done !== 'created') throw new Error('not created');
			identity(email, 'g-second');
			const done = await come('google', leave('google').arrival);
			expect(done.done).toBe('refused');
			if (done.done === 'refused')
				expect(done.message).toContain('connect Google on your Account page');
			expect(await linksOf(made.account.id)).toHaveLength(1);

			// Made with a password, then GitHub connected with the same email: shown from then on.
			const existing = await signedUp();
			identity(existing.email, 'g-owner');
			const connected = await come('github', leave('github', 'connect', existing.id).arrival, {
				signedInAs: existing.id
			});
			expect(connected.done).toBe('connected');
			const [row] = await db().select().from(account).where(eq(account.id, existing.id));
			expect(row?.emailVerifiedAt).not.toBeNull();
			identity(existing.email, 'g-someone-else');
			expect((await come('google', leave('google').arrival)).done).toBe('refused');
		});

		it('connecting a provider of another email leaves the account’s own email not shown', async () => {
			const existing = await signedUp();
			await connectProvider(
				db(),
				existing.id,
				'github',
				{ subject: 'g-elsewhere', email: 'elsewhere@example.com' },
				T0
			);
			const [row] = await db().select().from(account).where(eq(account.id, existing.id));
			expect(row?.emailVerifiedAt).toBeNull();
		});

		it('is connected on Account by the signed-in person, and then signs in through it', async () => {
			const existing = await signedUp();
			identity(existing.email, 'g-the-real-owner');
			const done = await come('google', leave('google', 'connect', existing.id).arrival, {
				signedInAs: existing.id
			});
			expect(done.done).toBe('connected');
			const again = await come('google', leave('google').arrival);
			expect(again).toMatchObject({ done: 'signed-in', account: { id: existing.id } });
		});
	});

	describe('a deleted account is never reached', () => {
		it('does not sign in through a link that outlived it, and the link goes with the deletion', async () => {
			identity(address(), 'g-leaving');
			const first = await come('google', leave('google').arrival);
			if (first.done !== 'created') throw new Error('not created');
			await db()
				.update(account)
				.set({ deletedAt: T0, email: `deleted:${first.account.id}`, passwordHash: '' })
				.where(eq(account.id, first.account.id));
			expect(await signInThroughLink(db(), 'google', 'g-leaving', T0)).toBeNull();
			expect((await come('google', leave('google').arrival)).done).toBe('refused');
			expect(await db().$count(session, eq(session.accountId, first.account.id))).toBe(1);
			// With its links removed (ADR-0045 rule 10), the same provider account starts a new account.
			await removeProviderLinks(db(), first.account.id);
			expect(await linksOf(first.account.id)).toHaveLength(0);
			const fresh = await come('google', leave('google').arrival);
			expect(fresh.done).toBe('created');
			if (fresh.done === 'created') expect(fresh.account.id).not.toBe(first.account.id);
		});

		it('cannot be connected to', async () => {
			const person = await signedUp();
			await db().update(account).set({ deletedAt: T0 }).where(eq(account.id, person.id));
			const who = { subject: 'gone-1', email: 'x@example.com' };
			expect(await connectProvider(db(), person.id, 'github', who, T0)).toBe('gone');
		});
	});

	describe('TSK-5C104C connecting, disconnecting and a first password', () => {
		it('refuses a provider account that belongs to another account, and a second one of the same provider', async () => {
			const a = await signedUp();
			const b = await signedUp();
			const id = { subject: 'shared-subject', email: 'shared@example.com' };
			expect(await connectProvider(db(), a.id, 'github', id, T0)).toBe('connected');
			expect(await connectProvider(db(), a.id, 'github', id, T0)).toBe('already');
			expect(await connectProvider(db(), b.id, 'github', id, T0)).toBe('taken');
			const another = { ...id, subject: 'another' };
			expect(await connectProvider(db(), a.id, 'github', another, T0)).toBe('other');
			expect(await linksOf(b.id)).toHaveLength(0);
			expect(await linksOf(a.id)).toHaveLength(1);
		});

		it('shows each provider with when it was connected', async () => {
			const a = await signedUp();
			await connectProvider(db(), a.id, 'google', { subject: 'm-1', email: 'm@example.com' }, T0);
			const methods = await methodsOf(db(), a.id);
			expect(methods.hasPassword).toBe(true);
			expect(methods.links).toEqual([{ provider: 'google', linkedAt: T0 }]);
		});

		it('disconnects while another way in is left, and refuses when none would be', async () => {
			// A password and one provider: it can go.
			const withPassword = await signedUp();
			const one = { subject: 'd-1', email: 'd@example.com' };
			await connectProvider(db(), withPassword.id, 'google', one, T0);
			expect(await disconnectProvider(db(), withPassword.id, 'google')).toBe('disconnected');
			expect(await disconnectProvider(db(), withPassword.id, 'google')).toBe('not-linked');
			// No password and one provider: it cannot.
			identity(address(), 'g-only-way');
			const only = await come('google', leave('google').arrival);
			if (only.done !== 'created') throw new Error('not created');
			expect(await disconnectProvider(db(), only.account.id, 'google')).toBe('no-way-in');
			expect(await linksOf(only.account.id)).toHaveLength(1);
			// No password and two providers: one can go, then the other cannot.
			const second = { subject: 'gh-2', email: 'gh@example.com' };
			await connectProvider(db(), only.account.id, 'github', second, T0);
			expect(await disconnectProvider(db(), only.account.id, 'google')).toBe('disconnected');
			expect(await disconnectProvider(db(), only.account.id, 'github')).toBe('no-way-in');
		});

		it('never lets two disconnects at once leave no way in', async () => {
			identity(address(), 'g-two-at-once');
			const twin = await come('google', leave('google').arrival);
			if (twin.done !== 'created') throw new Error('not created');
			const gh = { subject: 'gh-3', email: 'gh3@example.com' };
			await connectProvider(db(), twin.account.id, 'github', gh, T0);
			const results = await Promise.all([
				disconnectProvider(db(), twin.account.id, 'google'),
				disconnectProvider(db(), twin.account.id, 'github')
			]);
			expect([...results].sort()).toEqual(['disconnected', 'no-way-in']);
			expect(await linksOf(twin.account.id)).toHaveLength(1);
		});

		it('lets an account with no password set one, hashed as at sign-up, and then sign in by it', async () => {
			const email = address();
			identity(email, 'g-sets-password');
			const made = await come('google', leave('google').arrival);
			if (made.done !== 'created') throw new Error('not created');
			const id = made.account.id;
			const token = made.session.token;
			// The session started a minute after T0 (come); two minutes on is still a recent sign-in.
			const soon = new Date(T0.getTime() + 2 * 60_000);
			const set = (input: { password: string; confirm: string }, now = soon, t = token) =>
				setFirstPassword(db(), id, t, input, now, `c-first-${n}`);
			expect((await set({ password: 'short', confirm: 'short' })).ok).toBe(false);
			const mismatch = await set({ password: PASSWORD, confirm: 'a different one entirely' });
			expect(mismatch.ok).toBe(false);
			if (!mismatch.ok) expect(mismatch.problems.confirm).toBeTruthy();
			// A password is a new way in (ADR-0049 rule 1): not from a sign-in older than ten minutes, nor from a
			// session that is not this account's.
			const stale = await set(
				{ password: PASSWORD, confirm: PASSWORD },
				new Date(T0.getTime() + 12 * 60_000)
			);
			expect(stale.ok).toBe(false);
			if (!stale.ok) expect(stale.problems.form).toContain('fresh sign-in');
			const otherSession = await set(
				{ password: PASSWORD, confirm: PASSWORD },
				soon,
				'not-a-token'
			);
			expect(otherSession.ok).toBe(false);
			expect((await db().select().from(account).where(eq(account.id, id)))[0]?.passwordHash).toBe(
				''
			);
			expect(await set({ password: PASSWORD, confirm: PASSWORD })).toEqual({ ok: true });
			const [row] = await db().select().from(account).where(eq(account.id, id));
			expect(row?.passwordHash.startsWith('scrypt$')).toBe(true);
			expect((await signIn(db(), { email, password: PASSWORD }, T0, `c-${n}`)).ok).toBe(true);
			expect((await methodsOf(db(), id)).hasPassword).toBe(true);
			// It is not a way to change a password: that is done on Account, with the current one.
			const again = await set({
				password: 'another long enough one',
				confirm: 'another long enough one'
			});
			expect(again.ok).toBe(false);
			if (!again.ok) expect(again.problems.form).toContain('already have a password');
			// With a password, the provider can now be disconnected.
			expect(await disconnectProvider(db(), id, 'google')).toBe('disconnected');
		});

		it('removes every provider link of an account, and only that account’s', async () => {
			const a = await signedUp();
			const b = await signedUp();
			await connectProvider(db(), a.id, 'google', { subject: 'rm-a', email: 'a@example.com' }, T0);
			await connectProvider(db(), a.id, 'github', { subject: 'rm-a2', email: 'a@example.com' }, T0);
			await connectProvider(db(), b.id, 'google', { subject: 'rm-b', email: 'b@example.com' }, T0);
			await removeProviderLinks(db(), a.id);
			expect(await linksOf(a.id)).toHaveLength(0);
			expect(await linksOf(b.id)).toHaveLength(1);
		});
	});

	describe('what is logged and kept', () => {
		it('writes no code, token or email to any log, on success or failure', async () => {
			const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
				vi.spyOn(console, m).mockImplementation(() => {})
			);
			const email = address();
			identity(email, 'g-quiet');
			await come('google', leave('google').arrival);
			stub.refuseToken = true;
			await come('google', leave('google').arrival);
			stub.refuseToken = false;
			stub.who.google = { sub: 'g-quiet', email, email_verified: false };
			await come('google', leave('google').arrival);
			const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
			for (const secret of [CODE, 'stub-access-1', email, 'g-quiet'])
				expect(logged).not.toContain(secret);
		});

		it('keeps no token, name or picture: a link is the provider, its id, the email and the time', async () => {
			identity(address(), 'g-keeps-little');
			const done = await come('google', leave('google').arrival);
			if (done.done !== 'created') throw new Error('not created');
			const [link] = await linksOf(done.account.id);
			expect(Object.keys(link!).sort()).toEqual([
				'accountId',
				'email',
				'linkedAt',
				'provider',
				'subject'
			]);
			expect(JSON.stringify(link)).not.toContain('stub-access-1');
		});
	});

	describe('TSK-009456 the stand-in answers as a provider does', () => {
		/** A fetch that asks the stand-in's own functions, as its routes do. */
		const viaStandIn = (url: string, init: RequestInit): Promise<Response> => {
			const [, , , provider, end] = new URL(url).pathname.split('/') as [
				string,
				string,
				string,
				Provider,
				string
			];
			if (init.method === 'POST')
				return Promise.resolve(tokenReply(provider, new URLSearchParams(init.body as string)));
			const auth = (init.headers as Record<string, string>).authorization ?? null;
			return Promise.resolve(userReply(provider, end, auth));
		};
		const config = (provider: Provider) => ({
			provider,
			clientId: 'kairan-stand-in',
			clientSecret: 'kairan-stand-in',
			scope: '',
			endpoints: standInEndpoints('http://localhost:5173')[provider],
			standIn: true
		});

		it.each(['google', 'github'] as const)(
			'plays %s: the same email is the same account, an unverified one is refused',
			async (provider) => {
				const redirectUri = `http://localhost:5173/signin/${provider}/callback`;
				const { flow, challenge } = newFlow({
					provider,
					kind: 'signin',
					accountId: null,
					to: null,
					redirectUri,
					now: T0
				});
				const email = address();
				const code = makeCode({ provider, email, verified: true, challenge, redirectUri });
				if (!code.ok) throw new Error(code.problem);
				const args = { code: code.code, verifier: flow.verifier, redirectUri };
				const first = await identify(config(provider), args, viaStandIn);
				expect(first).toMatchObject({ ok: true, identity: { email } });
				expect(await identify(config(provider), args, viaStandIn)).toEqual(first);
				// The wrong verifier fails PKCE at the token step.
				const wrong = { ...args, verifier: 'not the verifier' };
				expect(await identify(config(provider), wrong, viaStandIn)).toEqual({
					ok: false,
					reason: 'exchange'
				});
				const no = makeCode({ provider, email, verified: false, challenge, redirectUri });
				if (!no.ok) throw new Error('no code');
				expect(await identify(config(provider), { ...args, code: no.code }, viaStandIn)).toEqual({
					ok: false,
					reason: 'unverified'
				});
				// A code for the other provider does not work here.
				const other = provider === 'google' ? 'github' : 'google';
				expect(await identify(config(other), args, viaStandIn)).toEqual({
					ok: false,
					reason: 'exchange'
				});
			}
		);

		it('closes the connection after every answer, so a busy laptop never reuses one just closed', () => {
			const answers = [
				tokenReply('github', new URLSearchParams()),
				userReply('github', 'user', null),
				userReply('google', 'userinfo', null)
			];
			for (const answer of answers) expect(answer.headers.get('connection')).toBe('close');
		});
	});
});
