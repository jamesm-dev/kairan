import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	pgSchema,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

/** Everything lives in its own Postgres schema: Supabase's public data API only serves `public`. */
export const kairan = pgSchema('kairan');

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const document = kairan.table('document', {
	id: uuid('id').primaryKey().defaultRandom(),
	title: text('title').notNull(),
	createdAt: instant('created_at').notNull()
});

/** One step or one heading of a document: the small thing a decision attaches to (ADR-0004). */
export const section = kairan.table(
	'section',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['heading', 'step'] }).notNull(),
		text: text('text').notNull()
	},
	(t) => [
		index('section_document_position').on(t.documentId, t.position),
		check('section_kind', sql`${t.kind} in ('heading', 'step')`)
	]
);

/**
 * The record of why (ADR-0005). Append-only: the trigger in drizzle/0001_event_append_only.sql
 * refuses update, delete and truncate, whoever asks. Rows are written only by `record()`.
 */
export const event = kairan.table(
	'event',
	{
		id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		// Not a foreign key: a removed section is gone from `section`, and its history stays here.
		sectionId: uuid('section_id'),
		type: text('type').notNull(),
		// A label, never a name or an address, so a person can be erased without touching an entry.
		actorLabel: text('actor_label').notNull(),
		viaAgent: boolean('via_agent').notNull().default(false),
		at: instant('at').notNull(),
		before: text('before'),
		after: text('after'),
		reason: text('reason')
	},
	(t) => [index('event_document').on(t.documentId, t.id)]
);

/** One row for each time a background job ran: how anyone can tell that the jobs are alive. */
export const jobRun = kairan.table(
	'job_run',
	{
		id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
		job: text('job').notNull(),
		startedAt: instant('started_at').notNull(),
		finishedAt: instant('finished_at'),
		error: text('error')
	},
	(t) => [index('job_run_job_started').on(t.job, t.startedAt)]
);

// The tables below are written directly, not through `record()`: the event log is per document
// (document_id NOT NULL), like `job_run`. Access to documents is recorded by TSK-C28F1A.

/** A person. The email is stored trimmed and lowercased; it identifies an account and proves nothing. */
export const account = kairan.table(
	'account',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		email: text('email').notNull(),
		passwordHash: text('password_hash').notNull(),
		createdAt: instant('created_at').notNull()
	},
	(t) => [uniqueIndex('account_email').on(t.email)]
);

/** A signed-in browser. The id is the SHA-256 of the cookie's token: the token itself is never stored. */
export const session = kairan.table(
	'session',
	{
		id: text('id').primaryKey(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		createdAt: instant('created_at').notNull(),
		expiresAt: instant('expires_at').notNull()
	},
	(t) => [index('session_account').on(t.accountId)]
);

/** A one-time code for a lost password. Only the SHA-256 of the normalised code is stored. */
export const recoveryCode = kairan.table(
	'recovery_code',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		codeHash: text('code_hash').notNull(),
		usedAt: instant('used_at')
	},
	(t) => [index('recovery_code_account').on(t.accountId)]
);

/** Counts that slow down guessing. Keys are SHA-256 hashes, never an email or an address. */
export const attemptCounter = kairan.table('attempt_counter', {
	key: text('key').primaryKey(),
	count: integer('count').notNull(),
	windowStart: instant('window_start').notNull(),
	lastAt: instant('last_at').notNull()
});
