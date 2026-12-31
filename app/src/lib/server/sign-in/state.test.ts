/** TSK-35B451 the state cookie: sealed, bound to its provider and flow, and good for ten minutes. */
import { describe, expect, it } from 'vitest';
import { lockFrom } from '#lib/server/team/key.ts';
import { authorizeUrl } from './exchange.ts';
import type { ProviderConfig } from './providers.ts';
import {
	challengeOf,
	CLAIM_SECONDS,
	claimCookie,
	FLOW_SECONDS,
	newFlow,
	openClaim,
	openFlow,
	sealClaim,
	sealFlow,
	stateCookie
} from './state.ts';

const lock = lockFrom('a long enough phrase for the tests of the sign-in cookie')!;
const other = lockFrom('a different long enough phrase for the sign-in tests')!;
const T0 = new Date('2026-12-21T10:00:00Z');
const REDIRECT = 'https://kairan.example/signin/google/callback';

const made = (kind: 'signin' | 'connect' = 'signin', provider: 'google' | 'github' = 'google') =>
	newFlow({
		provider,
		kind,
		accountId: kind === 'connect' ? 'account-1' : null,
		to: '/documents',
		redirectUri: REDIRECT,
		now: T0
	});

describe('TSK-35B451 the state cookie', () => {
	it('is random each time and the challenge is the verifier’s SHA-256', () => {
		const a = made();
		const b = made();
		expect(a.flow.state).not.toBe(b.flow.state);
		expect(a.flow.verifier).not.toBe(b.flow.verifier);
		expect(a.flow.verifier).toHaveLength(43);
		expect(a.challenge).toBe(challengeOf(a.flow.verifier));
	});

	it('opens to what it sealed, for the same provider within ten minutes', () => {
		const { flow } = made('connect');
		const sealed = sealFlow(lock, flow);
		expect(sealed).not.toContain(flow.verifier);
		expect(openFlow(lock, sealed, 'google', new Date(T0.getTime() + 9 * 60_000))).toEqual(flow);
	});

	it('does not open when missing, past its time, sealed under another secret, for another provider or changed', () => {
		const { flow } = made();
		const sealed = sealFlow(lock, flow);
		expect(openFlow(lock, undefined, 'google', T0)).toBeNull();
		expect(openFlow(lock, '', 'google', T0)).toBeNull();
		expect(openFlow(lock, 'not a cookie', 'google', T0)).toBeNull();
		expect(
			openFlow(lock, sealed, 'google', new Date(T0.getTime() + FLOW_SECONDS * 1000))
		).toBeNull();
		expect(openFlow(other, sealed, 'google', T0)).toBeNull();
		expect(openFlow(lock, sealed, 'github', T0)).toBeNull();
		const bytes = Buffer.from(sealed, 'base64url');
		bytes[bytes.length - 3] = (bytes[bytes.length - 3] ?? 0) ^ 1;
		expect(openFlow(lock, bytes.toString('base64url'), 'google', T0)).toBeNull();
	});

	it('cannot turn a signing-in flow into a connecting one, or the reverse', () => {
		const signin = made('signin').flow;
		const connect = made('connect').flow;
		// A forged flow that claims to connect with no account, or to sign in with one, is refused even when sealed.
		expect(openFlow(lock, sealFlow(lock, { ...signin, kind: 'connect' }), 'google', T0)).toBeNull();
		expect(openFlow(lock, sealFlow(lock, { ...connect, kind: 'signin' }), 'google', T0)).toBeNull();
		expect(openFlow(lock, sealFlow(lock, signin), 'google', T0)?.kind).toBe('signin');
		expect(openFlow(lock, sealFlow(lock, connect), 'google', T0)?.accountId).toBe('account-1');
	});

	it('names one cookie for each provider', () => {
		expect(stateCookie('google')).not.toBe(stateCookie('github'));
	});
});

describe('TSK-35B451 the address a person is sent to', () => {
	const config: ProviderConfig = {
		provider: 'google',
		clientId: 'the-client',
		clientSecret: 'the-client-shh',
		scope: 'openid email profile',
		endpoints: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'x' },
		standIn: false
	};

	it('carries the state and a PKCE S256 challenge, and never the client secret or the verifier', () => {
		const { flow, challenge } = made();
		const url = new URL(
			authorizeUrl(config, { redirectUri: REDIRECT, state: flow.state, challenge })
		);
		expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
		expect(Object.fromEntries(url.searchParams)).toEqual({
			client_id: 'the-client',
			redirect_uri: REDIRECT,
			response_type: 'code',
			scope: 'openid email profile',
			state: flow.state,
			code_challenge: challenge,
			code_challenge_method: 'S256'
		});
		expect(url.toString()).not.toContain('the-client-shh');
		expect(url.toString()).not.toContain(flow.verifier);
	});
});

describe('ADR-0049 the claim cookie', () => {
	const claim = {
		provider: 'google' as const,
		subject: 'g-123',
		email: 'person@example.com',
		to: '/documents',
		until: T0.getTime() + CLAIM_SECONDS * 1000
	};

	it('opens to what it sealed, for the same provider within its ten minutes, and shows nothing it holds', () => {
		const sealed = sealClaim(lock, claim);
		expect(sealed).not.toContain('person@example.com');
		expect(sealed).not.toContain('g-123');
		expect(openClaim(lock, sealed, 'google', new Date(T0.getTime() + 9 * 60_000))).toEqual(claim);
		expect(claimCookie('google')).not.toBe(stateCookie('google'));
	});

	it('does not open past its time, under another secret, for another provider, changed, or as a flow', () => {
		const sealed = sealClaim(lock, claim);
		expect(openClaim(lock, sealed, 'google', new Date(claim.until))).toBeNull();
		expect(openClaim(other, sealed, 'google', T0)).toBeNull();
		expect(openClaim(lock, sealed, 'github', T0)).toBeNull();
		const bytes = Buffer.from(sealed, 'base64url');
		const last = bytes.length - 1;
		bytes[last] = (bytes[last] ?? 0) ^ 1;
		expect(openClaim(lock, bytes.toString('base64url'), 'google', T0)).toBeNull();
		expect(openClaim(lock, undefined, 'google', T0)).toBeNull();
		// A flow's cookie is not a claim, nor a claim's a flow: each is sealed for its own purpose.
		const flow = sealFlow(lock, made().flow);
		expect(openClaim(lock, flow, 'google', T0)).toBeNull();
		expect(openFlow(lock, sealed, 'google', T0)).toBeNull();
		// A claim with nothing to claim with does not open either.
		expect(openClaim(lock, sealClaim(lock, { ...claim, subject: '' }), 'google', T0)).toBeNull();
		expect(openClaim(lock, sealClaim(lock, { ...claim, email: '' }), 'google', T0)).toBeNull();
	});
});
