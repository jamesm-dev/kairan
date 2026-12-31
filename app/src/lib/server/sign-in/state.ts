/**
 * The state cookie (ADR-0045 rules 1 and 10, TSK-35B451): what a flow remembers between leaving for the
 * provider and coming back, in one cookie that is sealed so it cannot be read or forged. It names the provider,
 * the flow (signing in or connecting), for connecting the account, the random `state`, the PKCE verifier, the
 * way back and when it ends, so one flow can never finish another. Sealed with AES-256-GCM under a key drawn
 * from the secret the team keys already use (`keyLock`), with its own purpose bound in: a sealed team key does
 * not open here, nor this there.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { Provider } from './providers.ts';

/** How long a flow may take, from leaving for the provider to coming back. */
export const FLOW_SECONDS = 10 * 60;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PURPOSE = 'kairan sign-in state v1';

export type FlowKind = 'signin' | 'connect';
export type Flow = {
	provider: Provider;
	kind: FlowKind;
	/** For connecting: whose account. Null for signing in. */
	accountId: string | null;
	state: string;
	verifier: string;
	/** The address sent to the provider, sent again with the code. */
	redirectUri: string;
	/** A path on this site, already checked. */
	to: string | null;
	/** When the flow ends, in milliseconds. */
	until: number;
};

/** One cookie for each provider, so two flows in two tabs do not undo each other. */
export const stateCookie = (provider: Provider) => `kairan_oauth_${provider}`;
/** Only the callbacks and the starts below this path ever see it. */
export const STATE_PATH = '/signin';

const key = (lock: Buffer, purpose: string) =>
	Buffer.from(hkdfSync('sha256', lock, '', purpose, 32));

/** The PKCE challenge for a verifier: its SHA-256, base64url, method S256. */
export const challengeOf = (verifier: string) =>
	createHash('sha256').update(verifier).digest('base64url');

/** A new flow's secrets: a random state, and a PKCE verifier of 43 characters (32 random bytes). */
export function newFlow(args: {
	provider: Provider;
	kind: FlowKind;
	accountId: string | null;
	to: string | null;
	redirectUri: string;
	now: Date;
}): { flow: Flow; challenge: string } {
	const verifier = randomBytes(32).toString('base64url');
	const flow: Flow = {
		provider: args.provider,
		kind: args.kind,
		accountId: args.kind === 'connect' ? args.accountId : null,
		state: randomBytes(24).toString('base64url'),
		verifier,
		redirectUri: args.redirectUri,
		to: args.to,
		until: args.now.getTime() + FLOW_SECONDS * 1000
	};
	return { flow, challenge: challengeOf(verifier) };
}

/** Seals a value for one purpose and one provider: it opens only with both again. */
function seal(lock: Buffer, purpose: string, provider: Provider, value: unknown): string {
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv('aes-256-gcm', key(lock, purpose), iv);
	cipher.setAAD(Buffer.from(`${purpose}/${provider}`, 'utf8'));
	const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/** What a sealed value held, or null: nothing there, forged, sealed for another purpose or provider, or changed. */
function unseal(
	lock: Buffer,
	purpose: string,
	provider: Provider,
	sealed: string | undefined
): unknown {
	if (!sealed || sealed.length > 4096) return null;
	const raw = Buffer.from(sealed, 'base64url');
	if (raw.length <= IV_BYTES + TAG_BYTES) return null;
	try {
		const decipher = createDecipheriv('aes-256-gcm', key(lock, purpose), raw.subarray(0, IV_BYTES));
		decipher.setAAD(Buffer.from(`${purpose}/${provider}`, 'utf8'));
		decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
		return JSON.parse(
			Buffer.concat([
				decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
				decipher.final()
			]).toString('utf8')
		);
	} catch {
		return null;
	}
}

export function sealFlow(lock: Buffer, flow: Flow): string {
	return seal(lock, PURPOSE, flow.provider, flow);
}

const isText = (v: unknown): v is string => typeof v === 'string';

/** The flow, or null: nothing there, forged, sealed for the other provider, changed, or past its time. */
export function openFlow(
	lock: Buffer,
	sealed: string | undefined,
	provider: Provider,
	now: Date
): Flow | null {
	const f = unseal(lock, PURPOSE, provider, sealed) as Partial<Record<keyof Flow, unknown>> | null;
	if (!f || typeof f !== 'object') return null;
	if (f.provider !== provider) return null;
	if (f.kind !== 'signin' && f.kind !== 'connect') return null;
	if (!isText(f.state) || !isText(f.verifier) || !isText(f.redirectUri)) return null;
	if (typeof f.until !== 'number' || f.until <= now.getTime()) return null;
	const accountId = f.accountId === null ? null : isText(f.accountId) ? f.accountId : undefined;
	const to = f.to === null ? null : isText(f.to) ? f.to : undefined;
	if (accountId === undefined || to === undefined) return null;
	// Only a connecting flow names an account, and it always does.
	if ((f.kind === 'connect') !== (accountId !== null)) return null;
	return {
		provider,
		kind: f.kind,
		accountId,
		state: f.state,
		verifier: f.verifier,
		redirectUri: f.redirectUri,
		to,
		until: f.until
	};
}

/**
 * A claim (ADR-0049 rule 4): a provider has just shown that the person owns an email held by an account nobody
 * ever showed to own it. It waits, sealed in its own cookie, while the person reads what taking that account over
 * would do; it holds the provider account's id and the checked email, and nothing the provider sent besides.
 */
export type Claim = {
	provider: Provider;
	subject: string;
	email: string;
	/** A path on this site, already checked. */
	to: string | null;
	/** When the claim ends, in milliseconds. */
	until: number;
};

/** How long the person has to read the confirmation and answer it. */
export const CLAIM_SECONDS = 10 * 60;
const CLAIM_PURPOSE = 'kairan sign-in claim v1';
export const claimCookie = (provider: Provider) => `kairan_claim_${provider}`;

export function sealClaim(lock: Buffer, claim: Claim): string {
	return seal(lock, CLAIM_PURPOSE, claim.provider, claim);
}

/** The claim, or null: nothing there, forged, sealed for the other provider or as a flow, changed, or past its time. */
export function openClaim(
	lock: Buffer,
	sealed: string | undefined,
	provider: Provider,
	now: Date
): Claim | null {
	const c = unseal(lock, CLAIM_PURPOSE, provider, sealed) as Partial<
		Record<keyof Claim, unknown>
	> | null;
	if (!c || typeof c !== 'object') return null;
	if (c.provider !== provider) return null;
	if (!isText(c.subject) || c.subject === '' || !isText(c.email) || c.email === '') return null;
	if (typeof c.until !== 'number' || c.until <= now.getTime()) return null;
	const to = c.to === null ? null : isText(c.to) ? c.to : undefined;
	if (to === undefined) return null;
	return { provider, subject: c.subject, email: c.email, to, until: c.until };
}
