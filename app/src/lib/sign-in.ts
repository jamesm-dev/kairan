/** The two providers a person can sign in with besides a password (ADR-0045), and what each is called. */
export const PROVIDERS = ['google', 'github'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_NAMES: Record<Provider, string> = { google: 'Google', github: 'GitHub' };

export const isProvider = (value: unknown): value is Provider =>
	typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value);
