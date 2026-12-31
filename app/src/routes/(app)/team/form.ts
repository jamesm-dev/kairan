import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { Problem } from '#lib/server/team/index.ts';

/** What every team form answers with: which form it was for, and what went wrong or that it worked. */
export type Answer = { where: string; problem?: string; saved?: boolean };

export const text = (data: FormData, name: string) => {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
};

/** The signed-in account's id; anyone else is sent to sign in. The contract checks ownership again. */
export function actorOf(event: RequestEvent): string {
	if (!event.locals.account) redirect(303, resolve('/signin'));
	return event.locals.account.id;
}

/** The result of a contract call, as a form answer: the problem in plain words, or "saved". */
export function answer(where: string, result: { ok: true } | Problem) {
	return result.ok
		? ({ where, saved: true } satisfies Answer)
		: fail(400, { where, problem: result.problem } satisfies Answer);
}

export const refused = (where: string, problem: string) =>
	fail(400, { where, problem } satisfies Answer);
