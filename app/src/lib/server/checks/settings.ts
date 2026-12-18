/**
 * The settings the clash checker's functions read, and the post that starts the background function.
 * Light on purpose: the scheduled function imports this and must not bundle the worker or the AI client.
 */
import { chooseMediator, TEAM_KEYS_ALLOWED, type MediatorSetting } from '../mediator/choose.ts';

/** `MEDIATOR`: one of three words, or unset. Anything else stops the work rather than being guessed at. */
export function settingOf(raw: string | undefined): MediatorSetting | undefined {
	const value = raw?.trim();
	if (!value) return undefined;
	if (value === 'off' || value === 'practice' || value === 'claude') return value;
	// Never repeats the value.
	throw new Error('MEDIATOR must be off, practice or claude.');
}

/**
 * Whether nothing in the waiting line can be taken on the published site, so the schedule need not start the
 * worker for it: set off, or no key of Kairan's own (and no team's key may be used yet).
 */
export function checkerIsOff(env: Record<string, string | undefined>): boolean {
	const setting = settingOf(env.MEDIATOR);
	if (setting === 'off') return true;
	if (TEAM_KEYS_ALLOWED) return false;
	return (
		chooseMediator({
			setting,
			hosted: true,
			ownerKey: env.ANTHROPIC_API_KEY?.trim() || undefined
		}).kind === 'off'
	);
}

/** Starts the background function: the address and the secret are the site's own settings. */
export async function postToBackground(a: {
	url: string;
	secret: string;
	fetch?: typeof fetch;
}): Promise<void> {
	const send = a.fetch ?? fetch;
	const response = await send(new URL('/.netlify/functions/check-background', a.url), {
		method: 'POST',
		headers: { authorization: `Bearer ${a.secret}` },
		signal: AbortSignal.timeout(10_000)
	});
	if (!response.ok) throw new Error(`The background job answered ${response.status}.`);
}
