/**
 * Sends email through Resend's web API (TSK-AC9BE6, ADR-0043): one `fetch`, no package.
 *
 * - One email is one `POST /emails`. Resend answers 403 to a request with no `User-Agent`, so one is set.
 * - Each email carries an `Idempotency-Key`. Resend keeps a key for 24 hours, so a run that is tried again
 *   after a timeout never sends the same email twice.
 * - Nothing here logs an address, a key, a subject or a body: a line holds only the status and the error
 *   `name` Resend gave.
 *
 * What stops the run (`MailRefused`, so the sweep marks nobody and the next run tries again): a missing or
 * refused key (401, 403), an unverified domain or a test-only sender (403), a rate limit or a spent quota
 * (429), a Resend fault (5xx), a broken connection and a timeout. These are the same for every email, so
 * going on would only fail again.
 *
 * What does not: a 400, 409 or 422 is about this one email (an address Resend will not take, a key reused
 * with different words). It throws a plain `Error`, which the sweep counts as failed, gives back and
 * skips, so one bad address cannot hold up everyone else.
 *
 * Packaged into the Netlify functions: nothing here may import `$app/*` or the in-process database.
 */
import { MailRefused, type Mail, type Mailer } from './mailer.ts';

export const RESEND_URL = 'https://api.resend.com/emails';
/** How long one request may take. A scheduled run has 30 seconds in all. */
export const SEND_TIMEOUT_MS = 8_000;

type Options = {
	apiKey: string;
	/** An address at a domain verified at Resend. */
	from: string;
	fetch?: typeof fetch;
	url?: string;
	timeoutMs?: number;
};

/** Resend's error name, only if it is plain words: it goes into a log line and a message. */
async function errorName(response: Response): Promise<string> {
	try {
		const body: unknown = await response.json();
		const name = (body as { name?: unknown } | null)?.name;
		if (typeof name === 'string' && /^[a-z_]{1,60}$/.test(name)) return name;
	} catch {
		// Not JSON: the status says enough.
	}
	return 'unknown';
}

/** A mailer that sends through Resend. */
export function resendMailer({
	apiKey,
	from,
	fetch: call = fetch,
	url = RESEND_URL,
	timeoutMs = SEND_TIMEOUT_MS
}: Options): Mailer {
	const stop = (why: string): never => {
		console.error(`Email stopped: ${why}.`);
		throw new MailRefused(`Resend: ${why}.`);
	};
	return {
		name: 'resend',
		async send(mail: Mail) {
			let response: Response;
			try {
				response = await call(url, {
					method: 'POST',
					headers: {
						Authorization: `Bearer ${apiKey}`,
						'Content-Type': 'application/json',
						'User-Agent': 'kairan',
						'Idempotency-Key': mail.key
					},
					body: JSON.stringify({
						from,
						to: [mail.to],
						subject: mail.subject,
						html: mail.html,
						text: mail.text
					}),
					signal: AbortSignal.timeout(timeoutMs)
				});
			} catch {
				// The error text may repeat the address or the key: only fixed words are kept.
				return stop('the request failed or timed out');
			}
			if (response.ok) {
				// A 2xx holds the email's id; without it the answer is not Resend's, so it is not trusted.
				try {
					const body = (await response.json()) as { id?: unknown };
					if (typeof body?.id === 'string' && body.id) return;
				} catch {
					// Handled below.
				}
				return stop(`status ${response.status} with no email id`);
			}
			const name = await errorName(response);
			const why = `status ${response.status}, ${name}`;
			if (response.status === 401 || response.status === 403 || response.status === 429)
				return stop(why);
			if (response.status >= 500) return stop(why);
			// About this one email: logged, thrown plain, so the sweep gives it back and goes on.
			console.error(`Email refused: ${why}.`);
			throw new Error(`Resend refused one email: ${why}.`);
		}
	};
}
