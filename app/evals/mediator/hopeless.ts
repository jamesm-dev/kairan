/**
 * Errors that would fail every case the same way (TSK-BEE698): no key, a wrong one, no permission or no credit, from
 * either company. The scoring run stops on one instead of scoring a hundred failures.
 */
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

/** OpenAI says a spent balance in the code or type of a 429, never in its words. */
const spent = (v: unknown) => v === 'credit_balance_exhausted' || v === 'insufficient_quota';

export function hopeless(error: unknown): boolean {
	if (
		[
			Anthropic.CredentialsError,
			Anthropic.AuthenticationError,
			Anthropic.PermissionDeniedError,
			Anthropic.PaymentRequiredError
		].some((k) => error instanceof k)
	)
		return true;
	if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError)
		return true;
	return (
		error instanceof OpenAI.APIError &&
		error.status === 429 &&
		(spent(error.code) || spent(error.type))
	);
}
