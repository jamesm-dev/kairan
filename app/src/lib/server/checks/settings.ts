/**
 * The settings the clash checker's functions read, and the post that starts the background function.
 * Light on purpose: the scheduled function imports this and must not bundle the worker or the AI client.
 */
import { chooseMediator, type MediatorSetting } from '../mediator/choose.ts';
import { offeredModels } from '../mediator/scores.ts';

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
	// A team's own key may run for a model that met the bar, whatever Kairan's own key is.
	if (offeredModels().length > 0) return false;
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

// Kairan's own ceilings on what checks may cost on its own key (ADR-0040 rule 5). Only whoever runs Kairan sets
// them, in whole dollars, in the server's settings: no page changes them.
export const DEFAULT_TEAM_CEILING = 20;
export const DEFAULT_SITE_CEILING = 100;

/** A setting in whole dollars, 0 to 100,000: unset is the default, anything else throws, never repeating the value. */
export function dollarsOf(name: string, value: string | undefined, fallback: number): number {
	const v = value?.trim();
	if (!v) return fallback;
	if (!/^\d{1,6}$/.test(v) || Number(v) > 100000)
		throw new Error(`${name} must be a whole number of dollars, 0 to 100000.`);
	return Number(v);
}

/** The two ceilings, in cents: what any one team on Kairan's key may spend a month, and what all of them may. */
export function ceilingsOf(env: Record<string, string | undefined>): {
	teamCents: number;
	siteCents: number;
} {
	return {
		teamCents:
			dollarsOf('CHECKS_TEAM_CEILING', env.CHECKS_TEAM_CEILING, DEFAULT_TEAM_CEILING) * 100,
		siteCents: dollarsOf('CHECKS_SITE_CEILING', env.CHECKS_SITE_CEILING, DEFAULT_SITE_CEILING) * 100
	};
}
