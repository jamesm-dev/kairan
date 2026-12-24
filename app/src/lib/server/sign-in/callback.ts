/**
 * What happens when a person comes back from Google or GitHub (ADR-0045, TSK-35B451, TSK-1D4EB6, TSK-5C104C):
 * every check, in one place, with the page's words. It answers; the route sets the cookie and redirects.
 * Nothing here logs, and every refusal is one fixed sentence: no code, token, email or address is repeated.
 */
import { timingSafeEqual } from 'node:crypto';
import type { Account, NewSession } from '#lib/server/accounts/index.ts';
import {
	claimTry,
	counterKey,
	FREE_FAILURES_PER_CLIENT,
	releaseTry,
	tooManyTries
} from '#lib/server/accounts/slowdown.ts';
import type { Db } from '#lib/server/db/types.ts';
import { identify, type Fetch } from './exchange.ts';
import { connectProvider, createThroughProvider, signInThroughLink } from './links.ts';
import { PROVIDER_NAMES, type ProviderConfig } from './providers.ts';
import { openFlow } from './state.ts';

export type Finished =
	| { done: 'refused'; message: string; to: string | null }
	| { done: 'signed-in'; account: Account; session: NewSession; to: string | null }
	| {
			done: 'created';
			account: Account;
			session: NewSession;
			recoveryCodes: string[];
			to: string | null;
	  }
	| { done: 'connected' }
	/** The email is held by an account nobody ever showed to own it: the person may claim it (ADR-0049 rule 4). */
	| { done: 'claim'; identity: { subject: string; email: string }; to: string | null };

const refused = (message: string, to: string | null = null): Finished => ({
	done: 'refused',
	message,
	to
});

const NO_FLOW = 'That sign-in did not start here, or it took too long. Please start again.';

const same = (a: string, b: string) => {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
};

export type Arrival = {
	/** The sealed state cookie, if the browser sent one. */
	sealed: string | undefined;
	/** What the provider put in the address. */
	state: string | null;
	code: string | null;
	/** The provider sent `error`: the person said no, or it failed on its side. */
	denied: boolean;
};

/**
 * Finishes a flow. `signedInAs` is the account the session cookie names right now, which only a connecting
 * flow uses. The client is counted before any request to the provider, as sign-in counts its tries, and a
 * finished sign-in gives its try back.
 */
export async function finishFlow(
	db: Db,
	config: ProviderConfig,
	deps: { lock: Buffer; now: Date; client: string; signedInAs: string | null; fetch?: Fetch },
	arrival: Arrival
): Promise<Finished> {
	const name = PROVIDER_NAMES[config.provider];
	const flow = openFlow(deps.lock, arrival.sealed, config.provider, deps.now);
	if (!flow) return refused(NO_FLOW);
	const back = flow.to;
	// A different state than the one this browser started with is somebody else's flow, or a forged address.
	if (!arrival.state || !same(arrival.state, flow.state)) return refused(NO_FLOW);
	if (arrival.denied)
		return refused(`You did not finish signing in with ${name}. You can try again.`, back);
	const code = arrival.code;
	if (!code || code.length > 2048) return refused(NO_FLOW, back);
	// A connecting flow finishes only for the account that started it, and only while still signed in as it.
	if (flow.kind === 'connect' && flow.accountId !== deps.signedInAs)
		return refused(`Sign in again, then connect ${name} from your Account page.`);

	const key = counterKey('fail-client', deps.client);
	const wait = await claimTry(db, key, FREE_FAILURES_PER_CLIENT, deps.now);
	if (wait > 0) return refused(tooManyTries(wait), back);

	const found = await identify(
		config,
		{ code, verifier: flow.verifier, redirectUri: flow.redirectUri },
		deps.fetch
	);
	if (!found.ok) {
		if (found.reason === 'unverified')
			return refused(
				config.provider === 'github'
					? 'GitHub shows no verified primary email on your account. Verify one on GitHub, then try again.'
					: 'Google has not verified your email address. Verify it with Google, then try again.',
				back
			);
		return refused(`${name} did not answer as expected. Please try again.`, back);
	}
	const { identity } = found;
	let result: Finished;
	if (flow.kind === 'connect') {
		const accountId = flow.accountId!;
		const connected = await connectProvider(db, accountId, config.provider, identity, deps.now);
		result =
			connected === 'connected' || connected === 'already'
				? { done: 'connected' }
				: refused(
						connected === 'taken'
							? `That ${name} account is already connected to another Kairan account.`
							: connected === 'other'
								? `Another ${name} account is already connected to yours. Disconnect it first.`
								: 'Sign in again, then connect it from your Account page.'
					);
	} else {
		result = await signInOrCreate(db, config, identity, deps.now, back);
	}
	if (result.done !== 'refused') await releaseTry(db, key);
	return result;
}

async function signInOrCreate(
	db: Db,
	config: ProviderConfig,
	identity: { subject: string; email: string },
	now: Date,
	to: string | null
): Promise<Finished> {
	const name = PROVIDER_NAMES[config.provider];
	const known = await signInThroughLink(db, config.provider, identity.subject, now);
	if (known) return { done: 'signed-in', account: known.account, session: known.session, to };
	// Never joined by the email (rule 5): whoever made that account first may not be the address's owner.
	const made = await createThroughProvider(db, config.provider, identity, now);
	if (made.ok)
		return {
			done: 'created',
			account: made.account,
			session: made.session,
			recoveryCodes: made.recoveryCodes,
			to
		};
	if (made.reason === 'unverified') return { done: 'claim', identity, to };
	return refused(
		made.reason === 'exists'
			? `There is already a Kairan account for that email. Sign in as you usually do, then connect ${name} on your Account page.`
			: 'That did not work. Please try again.',
		to
	);
}
