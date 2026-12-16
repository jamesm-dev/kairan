import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

/** Everything lives in its own Postgres schema: Supabase's public data API only serves `public`. */
export const kairan = pgSchema('kairan');

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const document = kairan.table(
	'document',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		title: text('title').notNull(),
		// The team the document belongs to. Null for the public example, which belongs to no team.
		organizationId: uuid('organization_id').references(() => organization.id),
		createdAt: instant('created_at').notNull(),
		// Goes up by one each time a submitted draft changes the text (ADR-0014).
		version: integer('version').notNull().default(1)
	},
	(t) => [
		index('document_organization').on(t.organizationId),
		// Two documents of a team never share a title, whatever the case.
		uniqueIndex('document_team_title')
			.on(t.organizationId, sql`lower(${t.title})`)
			.where(sql`${t.organizationId} is not null`)
	]
);

/**
 * One top-level Markdown block of a document: a heading, a step (a list item), a paragraph...: the small
 * thing a decision attaches to (ADR-0004). `text` is the block's exact Markdown (ADR-0014).
 */
export const section = kairan.table(
	'section',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		position: integer('position').notNull(),
		kind: text('kind', {
			enum: ['heading', 'step', 'paragraph', 'code', 'quote', 'callout', 'table', 'rule']
		}).notNull(),
		text: text('text').notNull()
	},
	(t) => [
		index('section_document_position').on(t.documentId, t.position),
		check(
			'section_kind',
			sql`${t.kind} in ('heading', 'step', 'paragraph', 'code', 'quote', 'callout', 'table', 'rule')`
		)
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
		// Null for a change to a team, which is not about one document (ADR-0013). One of the two is set.
		documentId: uuid('document_id').references(() => document.id),
		organizationId: uuid('organization_id').references(() => organization.id),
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
	(t) => [
		index('event_document').on(t.documentId, t.id),
		index('event_organization').on(t.organizationId, t.id),
		check('event_subject', sql`${t.documentId} is not null or ${t.organizationId} is not null`)
	]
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

// The tables below are written directly, not through `record()`, except teams (see below):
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

// Teams (ADR-0013). Changes go through `recordForTeam()`, with an event that carries the organization.

/** A team. The owner manages it and cannot be removed. */
export const organization = kairan.table('organization', {
	id: uuid('id').primaryKey().defaultRandom(),
	name: text('name').notNull(),
	ownerAccountId: uuid('owner_account_id')
		.notNull()
		.references(() => account.id),
	createdAt: instant('created_at').notNull()
});

/** The fixed list of things a role can allow. Rows are inserted by a migration, with the code that checks them. */
export const permission = kairan.table('permission', {
	name: text('name').primaryKey()
});

export const role = kairan.table(
	'role',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		name: text('name').notNull(),
		builtIn: boolean('built_in').notNull().default(false),
		createdAt: instant('created_at').notNull()
	},
	(t) => [uniqueIndex('role_team_name').on(t.organizationId, sql`lower(${t.name})`)]
);

export const rolePermission = kairan.table(
	'role_permission',
	{
		roleId: uuid('role_id')
			.notNull()
			.references(() => role.id),
		permission: text('permission')
			.notNull()
			.references(() => permission.name)
	},
	(t) => [primaryKey({ columns: [t.roleId, t.permission] })]
);

/** A person's place in a team. A removed one stays, with its label, so the record still reads. */
export const membership = kairan.table(
	'membership',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		roleId: uuid('role_id')
			.notNull()
			.references(() => role.id),
		label: text('label').notNull(),
		joinedAt: instant('joined_at').notNull(),
		removedAt: instant('removed_at')
	},
	(t) => [
		uniqueIndex('membership_one_active')
			.on(t.accountId)
			.where(sql`${t.removedAt} is null`),
		uniqueIndex('membership_team_label').on(t.organizationId, t.label),
		index('membership_team').on(t.organizationId)
	]
);

/**
 * An invite link. Only the SHA-256 of its token is stored. A personal one (ADR-0016) names the email it
 * is for, works once, and may bring one document: shared on joining with `documentRoleId`.
 */
export const invite = kairan.table(
	'invite',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		roleId: uuid('role_id')
			.notNull()
			.references(() => role.id),
		tokenHash: text('token_hash').notNull(),
		createdAt: instant('created_at').notNull(),
		expiresAt: instant('expires_at').notNull(),
		withdrawnAt: instant('withdrawn_at'),
		/** Lower-case. Set: only an account with this email may use it, once. */
		email: text('email'),
		documentId: uuid('document_id').references(() => document.id),
		documentRoleId: uuid('document_role_id').references(() => role.id)
	},
	(t) => [
		uniqueIndex('invite_token_hash').on(t.tokenHash),
		index('invite_team').on(t.organizationId),
		index('invite_document').on(t.documentId),
		check(
			'invite_document_personal',
			sql`(${t.documentId} is null or ${t.email} is not null) and (${t.documentRoleId} is null or ${t.documentId} is not null)`
		)
	]
);

/** Who joined with a link: it works once per person, and a personal link once in all. */
export const inviteUse = kairan.table(
	'invite_use',
	{
		inviteId: uuid('invite_id')
			.notNull()
			.references(() => invite.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		usedAt: instant('used_at').notNull(),
		/** True for a personal link: the index below then lets it be used once in all. */
		once: boolean('once').notNull().default(false)
	},
	(t) => [
		primaryKey({ columns: [t.inviteId, t.accountId] }),
		uniqueIndex('invite_use_once')
			.on(t.inviteId)
			.where(sql`${t.once}`)
	]
);

export const department = kairan.table(
	'department',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		name: text('name').notNull(),
		roleId: uuid('role_id')
			.notNull()
			.references(() => role.id),
		createdAt: instant('created_at').notNull()
	},
	(t) => [uniqueIndex('department_team_name').on(t.organizationId, sql`lower(${t.name})`)]
);

export const departmentMember = kairan.table(
	'department_member',
	{
		departmentId: uuid('department_id')
			.notNull()
			.references(() => department.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id)
	},
	(t) => [primaryKey({ columns: [t.departmentId, t.accountId] })]
);

/** A document placed in a department: only its members, people it is shared with and the team owner see it. */
export const documentDepartment = kairan.table(
	'document_department',
	{
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		departmentId: uuid('department_id')
			.notNull()
			.references(() => department.id)
	},
	(t) => [
		primaryKey({ columns: [t.documentId, t.departmentId] }),
		index('document_department_department').on(t.departmentId)
	]
);

/** A document shared directly with one member outside its departments, with a role (ADR-0013 rule 4). */
export const documentShare = kairan.table(
	'document_share',
	{
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		roleId: uuid('role_id')
			.notNull()
			.references(() => role.id),
		createdAt: instant('created_at').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.documentId, t.accountId] }),
		index('document_share_account').on(t.accountId)
	]
);

/** One person's private draft of one document: the whole Markdown, and the version it started from. */
export const draft = kairan.table(
	'draft',
	{
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		baseVersion: integer('base_version').notNull(),
		text: text('text').notNull(),
		savedAt: instant('saved_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.documentId, t.accountId] })]
);

/**
 * A private draft of a document not yet created (ADR-0017): what its author typed or imported, saved
 * as they write, so they can leave and come back. Only its author ever sees it, and only while they are
 * in its team; saving or discarding it writes no event. Creating the document deletes it in the same
 * change.
 */
export const newDraft = kairan.table(
	'new_draft',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		title: text('title').notNull(),
		text: text('text').notNull(),
		// What an import could not keep, in words, one per line. Null when it was typed.
		notes: text('notes'),
		createdAt: instant('created_at').notNull(),
		savedAt: instant('saved_at').notNull()
	},
	(t) => [index('new_draft_author').on(t.accountId, t.organizationId, t.savedAt)]
);
