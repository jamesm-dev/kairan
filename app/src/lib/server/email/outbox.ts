/**
 * The laptop's stand-in for an email service: what would have been sent is written to a table and read on
 * /dev/outbox. Nothing leaves the computer.
 */
import { desc } from 'drizzle-orm';
import { emailOutbox } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';
import type { Mailer } from './mailer.ts';

/** A mailer that writes to the outbox. */
export const outboxMailer = (db: Db): Mailer => ({
	name: 'outbox',
	async send(mail, now) {
		await db.insert(emailOutbox).values({
			toAddress: mail.to,
			subject: mail.subject,
			body: mail.text,
			link: mail.link,
			createdAt: now
		});
	}
});

/** The emails written so far, newest first. */
export const listOutbox = (db: Db, limit = 200) =>
	db.select().from(emailOutbox).orderBy(desc(emailOutbox.id)).limit(limit);
