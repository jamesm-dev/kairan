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
