/**
 * Who sends email, chosen in this one place (ADR-0024, TSK-2B288C):
 * - on a computer: the outbox table, which nothing leaves;
 * - published with `EMAIL_API_KEY` and `EMAIL_FROM`: Resend (TSK-AC9BE6, ADR-0043);
 * - published without both: nobody, and the sweeps do nothing.
 *
 * Packaged into the Netlify functions: nothing here may import `$app/*` or the in-process database.
 */
import type { Db } from '#lib/server/db/types.ts';
import { outboxMailer } from './outbox.ts';
import { resendMailer } from './resend.ts';

/** One email for one address. */
export type Mail = {
	to: string;
	subject: string;
	text: string;
	html: string;
	link: string;
	/**
	 * What makes this email the same email when a run is tried again: at most 256 characters, and no address
	 * or words in it. The email service sends one email for one key.
	 */
	key: string;
};

export type Mailer = {
	name: 'outbox' | 'resend';
	/** Resolves when the mail is handed over; rejects (`MailRefused` when nothing can be sent at all) if not. */
	send(mail: Mail, now: Date): Promise<void>;
};

/** The service cannot send anything now: the run stops and marks nothing, so no one is lost. */
export class MailRefused extends Error {
	constructor(message = 'The email service cannot send now.') {
		super(message);
		this.name = 'MailRefused';
	}
}

let toldNoSender = false;

/** The mailer for this place, or null when nothing should be sent. */
export function mailerFor(
	db: Db,
	a: { hosted: boolean; apiKey?: string | undefined; from?: string | undefined }
): Mailer | null {
	if (!a.hosted) return outboxMailer(db);
	const apiKey = a.apiKey?.trim();
	if (!apiKey) return null;
	const from = a.from?.trim();
	if (!from) {
		// A key with no sender address: sending nothing is safer than sending from a guess.
		if (!toldNoSender) {
			toldNoSender = true;
			console.error('EMAIL_API_KEY is set but EMAIL_FROM is not: no email is sent.');
		}
		return null;
	}
	return resendMailer({ apiKey, from });
}
