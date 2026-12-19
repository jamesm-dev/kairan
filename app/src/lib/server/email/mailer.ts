/**
 * Who sends email, chosen in this one place (ADR-0024, TSK-2B288C):
 * - on a computer: the outbox table, which nothing leaves;
 * - published with `EMAIL_API_KEY`: a placeholder that refuses, until the owner picks an email service;
 * - published without it: nobody, and the sweeps do nothing.
 * Nothing sends real email yet.
 *
 * Packaged into the Netlify functions: nothing here may import `$app/*` or the in-process database.
 */
import type { Db } from '#lib/server/db/types.ts';
import { outboxMailer } from './outbox.ts';

/** One email for one address. */
export type Mail = { to: string; subject: string; text: string; html: string; link: string };

export type Mailer = {
	name: 'outbox' | 'placeholder';
	/** Resolves when the mail is handed over; rejects (`MailRefused` when nothing can be sent at all) if not. */
	send(mail: Mail, now: Date): Promise<void>;
};

/** The service cannot send anything yet: the run stops and marks nothing, so no one is lost. */
export class MailRefused extends Error {
	constructor(message = 'No email service is set up yet.') {
		super(message);
		this.name = 'MailRefused';
	}
}

/** Stands in for the email service the owner has not chosen: it refuses every mail. */
const placeholder: Mailer = {
	name: 'placeholder',
	send: () => Promise.reject(new MailRefused())
};

/** The mailer for this place, or null when nothing should be sent. */
export function mailerFor(
	db: Db,
	a: { hosted: boolean; apiKey?: string | undefined }
): Mailer | null {
	if (!a.hosted) return outboxMailer(db);
	return a.apiKey?.trim() ? placeholder : null;
}
