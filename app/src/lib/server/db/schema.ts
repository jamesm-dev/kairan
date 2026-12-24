import { sql } from 'drizzle-orm';
import { KINDS } from '#lib/notices.ts';
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	type AnyPgColumn
} from 'drizzle-orm/pg-core';

/** Everything lives in its own Postgres schema: Supabase's public data API only serves `public`. */
export const kairan = pgSchema('kairan');

/** The kinds of notice (lib/notices.ts), as the words a check lists: only these fixed words are written. */
const kindList = sql.raw(KINDS.map((k) => `'${k}'`).join(', '));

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
		version: integer('version').notNull().default(1),
		// Where changes need agreeing to (ADR-0018): at most one round goes out in this many hours (0: each
		// change goes out at once), and people have this many to answer (ADR-0019).
		roundEveryHours: integer('round_every_hours').notNull().default(24),
		answerHours: integer('answer_hours').notNull().default(48),
		// When someone with doc:delete archived it; null while it is in use. The record keeps everything.
		archivedAt: instant('archived_at'),
		// The one person whose sign-off is the last step (ADR-0037), and whether it is asked for. Null and false
		// by default: nothing waits for an owner unless the creator or the team owner says so.
		ownerAccountId: uuid('owner_account_id').references((): AnyPgColumn => account.id),
		signOff: boolean('sign_off').notNull().default(false),
		// How many days a section stays fresh before someone is asked to confirm it (ADR-0038).
		freshDays: integer('fresh_days').notNull().default(90)
	},
	(t) => [
		index('document_organization').on(t.organizationId),
		check('document_sign_off', sql`not ${t.signOff} or ${t.ownerAccountId} is not null`),
		check('document_fresh_days', sql`${t.freshDays} > 0`),
		check('document_round_hours', sql`${t.roundEveryHours} >= 0 and ${t.answerHours} > 0`),
		// Two documents of a team never share a title, whatever the case.
		uniqueIndex('document_team_title')
			.on(t.organizationId, sql`lower(${t.title})`)
			.where(sql`${t.organizationId} is not null`),
		// A solo document (ADR-0044) has no team and names its owner; one person's never share a title either.
		uniqueIndex('document_solo_title')
			.on(t.ownerAccountId, sql`lower(${t.title})`)
			.where(sql`${t.organizationId} is null and ${t.ownerAccountId} is not null`)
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
		text: text('text').notNull(),
		// When it was last reviewed (ADR-0038): added or edited officially, or confirmed. The database's own
		// clock fills it for a writer that does not say; the ones that matter pass the entry's time.
		reviewedAt: instant('reviewed_at').notNull().defaultNow()
	},
	(t) => [
		index('section_document_position').on(t.documentId, t.position),
		index('section_document_reviewed').on(t.documentId, t.reviewedAt),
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
		reason: text('reason'),
		// The waiting change this is about (ADR-0018): asking, each answer, and the steps it changed once
		// agreed. Null for everything else, and for every entry from before rounds existed.
		submissionId: uuid('submission_id').references((): AnyPgColumn => submission.id),
		// Where a 'section.added' or 'section.moved' step goes: the id of the step it comes right after, or
		// 'first'. Entries of one change are written in the order of their places, so replaying them one by
		// one gives the document's order (documents/replay.ts). Null for everything else and for old entries.
		place: text('place'),
		// For an entry made through an agent's key (ADR-0009): the key's name, shown to every reader.
		// Null for everything a person did themselves, and for Kairan's and the checker's own entries.
		agentName: text('agent_name'),
		// What the person said that made the agent do it: kept only for them (Phase 3), never shown to others.
		evidence: text('evidence')
	},
	(t) => [
		index('event_document').on(t.documentId, t.id),
		index('event_organization').on(t.organizationId, t.id),
		// Who had a title before: asked for each new title, and for links written with an old one.
		index('event_old_title')
			.on(t.organizationId, sql`lower(${t.before})`, t.id)
			.where(sql`${t.type} = 'document.renamed'`),
		check('event_subject', sql`${t.documentId} is not null or ${t.organizationId} is not null`),
		// Through an agent exactly when a key's name is there, and evidence only for such an entry.
		check(
			'event_via_agent',
			sql`${t.viaAgent} = (${t.agentName} is not null) and (${t.evidence} is null or ${t.viaAgent})`
		)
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
		createdAt: instant('created_at').notNull(),
		// Set when the person deleted their account (ADR-0021): the row stays for the record to point at,
		// emptied of its email and password.
		deletedAt: instant('deleted_at'),
		// When Google or GitHub first showed this account's email to be its own (ADR-0049 rule 4): at a first sign-in
		// through one, or when one whose checked email is this one was connected. Null for an account made with a
		// password and never shown: a verified sign-in for its email may then take it over, after a confirmation.
		emailVerifiedAt: instant('email_verified_at'),
		// Whoever runs Kairan, who answers requests for access (ADR-0044). Set only by a command run against the
		// database, never by a page or a setting: an email address is not checked, so it proves nothing.
		siteAdmin: boolean('site_admin').notNull().default(false)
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

/**
 * A one-time link that lets someone back into their account when they cannot sign in (ADR-0041). Made by the
 * team owner for a current member, or by a restore (`madeBy` null). Only the SHA-256 of the link's token is
 * stored. At most one is open for an account: made again, the old one is withdrawn first.
 */
export const accessReset = kairan.table(
	'access_reset',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		tokenHash: text('token_hash').notNull(),
		// Null: the restore of a full copy made it (ADR-0039).
		madeBy: uuid('made_by').references(() => account.id),
		madeAt: instant('made_at').notNull(),
		expiresAt: instant('expires_at').notNull(),
		usedAt: instant('used_at'),
		withdrawnAt: instant('withdrawn_at')
	},
	(t) => [
		uniqueIndex('access_reset_token').on(t.tokenHash),
		index('access_reset_account').on(t.accountId),
		uniqueIndex('access_reset_one_open')
			.on(t.accountId)
			.where(sql`${t.usedAt} is null and ${t.withdrawnAt} is null`),
		check('access_reset_one_end', sql`${t.usedAt} is null or ${t.withdrawnAt} is null`)
	]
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
export const organization = kairan.table(
	'organization',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		name: text('name').notNull(),
		ownerAccountId: uuid('owner_account_id')
			.notNull()
			.references(() => account.id),
		createdAt: instant('created_at').notNull(),
		// The approval gate for the documents in no department (ADR-0018). Off: a change is official at once.
		gated: boolean('gated').notNull().default(false),
		// The most the team's checks may cost in a month, in cents (ADR-0040 rule 4): $20 for a new team.
		checkCapCents: integer('check_cap_cents').notNull().default(2000)
	},
	(t) => [
		check('organization_check_cap', sql`${t.checkCapCents} >= 0 and ${t.checkCapCents} <= 10000000`)
	]
);

/**
 * A team's own AI key (ADR-0021 rule 5, ADR-0022), one per team, from one of the companies in
 * `#lib/ai-providers.ts`. `sealed` is the key locked with AES-256-GCM under TEAM_KEY_SECRET and bound to
 * the team and the company: the readable key is never stored, and only its last four characters are
 * kept to show which one it is.
 */
export const teamKey = kairan.table(
	'team_key',
	{
		organizationId: uuid('organization_id')
			.primaryKey()
			.references(() => organization.id),
		provider: text('provider').notNull(),
		sealed: text('sealed').notNull(),
		lastFour: text('last_four').notNull(),
		setAt: instant('set_at').notNull(),
		// When the company last refused the key, and why as a fixed code, never its own message (ADR-0040 rule 9).
		failedAt: instant('failed_at'),
		failure: text('failure')
	},
	(t) => [
		check(
			'team_key_provider',
			sql`${t.provider} in ('anthropic', 'openai', 'google', 'mistral', 'xai', 'deepseek')`
		),
		check(
			'team_key_failure',
			sql`${t.failure} is null or ${t.failure} in ('refused', 'no_credit', 'gone', 'other')`
		),
		check('team_key_failure_pair', sql`(${t.failedAt} is null) = (${t.failure} is null)`)
	]
);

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
		createdAt: instant('created_at').notNull(),
		// The approval gate for every document placed in it (ADR-0018).
		gated: boolean('gated').notNull().default(false)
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
		savedAt: instant('saved_at').notNull(),
		// The official text it was written against, kept at its first save, and the steps it changes against
		// that text (space-separated step ids, like kept_against). Warnings read only `touched` (ADR-0038).
		// Null for a draft saved before this.
		baseText: text('base_text'),
		touched: text('touched'),
		// The document's newest event when the base was taken, so every look at what happened since starts after it.
		// Null for a draft saved before this: its lookups are not bounded.
		baseEventId: bigint('base_event_id', { mode: 'number' }),
		// Space-separated ids of the steps the author kept over newer words, and, for a step someone took out that they
		// put back, the id of the removed section. Null for none and for a draft saved before this.
		kept: text('kept'),
		// The waiting change of theirs it revises (ADR-0018): submitting it replaces that change. Null for
		// a change of its own.
		submissionId: uuid('submission_id').references(() => submission.id)
	},
	(t) => [primaryKey({ columns: [t.documentId, t.accountId] })]
);

/**
 * A submitted change that people agree to before it counts (ADR-0018, ADR-0019): one submitted draft,
 * with its reason. It waits from being submitted until it is agreed (its steps are then in `section`)
 * or goes back to its author. Changes that go out together share `outAt` and `deadline`: that is a
 * round. Written only through `record()`, holding the document's row lock, except `handledAt` and the text
 * that goes with it: picking up one's own change that came back, or letting it go, is the author's own
 * workspace, like a draft, and writes no event (ADR-0019 rule 9).
 */
export const submission = kairan.table(
	'submission',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		status: text('status', { enum: ['waiting', 'agreed', 'back'] }).notNull(),
		// The whole text it would make of the version it was written on. Null once nobody needs it.
		baseVersion: integer('base_version').notNull(),
		text: text('text'),
		reason: text('reason').notNull(),
		submittedAt: instant('submitted_at').notNull(),
		// Goes up each time its author revises it, so an answer is never given to a text nobody showed.
		revision: integer('revision').notNull().default(1),
		revisedAt: instant('revised_at'),
		revisionReason: text('revision_reason'),
		// How many steps it only gives another number. They are not among its steps.
		renumbered: integer('renumbered').notNull().default(0),
		// When its round went out, and until when people answer. Null while it waits for a round.
		outAt: instant('out_at'),
		deadline: instant('deadline'),
		// Since when it would be official, were it not for a clash with another waiting change (ADR-0020).
		heldAt: instant('held_at'),
		// Since when it is agreed but waits for the document's owner to sign it off (ADR-0037). The status stays
		// 'waiting', as with heldAt. Null when it waits for nobody.
		ownerDueAt: instant('owner_due_at'),
		settledAt: instant('settled_at'),
		// Why it went back: more than half objected, a step it changes is not what it was, its author took
		// it back, it makes the document too long, a clash over all it changes was settled for another, or its
		// author left the team (ADR-0026), or the document's owner turned it down (ADR-0037). Plain text in the database: a new reason needs no migration.
		backWhy: text('back_why', {
			enum: ['objected', 'changed', 'taken', 'long', 'settled', 'left', 'rejected']
		}),
		// When its author picked up a change that went back, or let it go.
		handledAt: instant('handled_at')
	},
	(t) => [
		index('submission_document').on(t.documentId, t.outAt),
		index('submission_waiting')
			.on(t.documentId, t.deadline)
			.where(sql`${t.status} = 'waiting'`),
		index('submission_back')
			.on(t.accountId, t.documentId)
			.where(sql`${t.status} = 'back' and ${t.handledAt} is null`),
		check('submission_status', sql`${t.status} in ('waiting', 'agreed', 'back')`),
		check('submission_out', sql`(${t.outAt} is null) = (${t.deadline} is null)`)
	]
);

/**
 * What a submitted change does, step by step: enough to show it and to make it again on a text that has
 * moved on elsewhere. As it was submitted, less the steps on which its author accepted another's version
 * (ADR-0020). Renumbering alone is left out, and only counted, in `submission.renumbered`.
 */
export const submissionStep = kairan.table(
	'submission_step',
	{
		submissionId: uuid('submission_id')
			.notNull()
			.references(() => submission.id),
		place: integer('place').notNull(),
		kind: text('kind', { enum: ['edited', 'added', 'removed', 'moved'] }).notNull(),
		// The step in `section`; for a new one, a made-up id that only the steps after it name.
		sectionId: uuid('section_id').notNull(),
		before: text('before'),
		after: text('after'),
		// SHA-256 of the step's words when the change was written: it is never made on other words.
		words: text('words'),
		// The same of the words it makes, for a step it rewords or takes out; null: nothing stands there.
		makes: text('makes'),
		// For a new step with which its author replaced another: that one.
		replaces: uuid('replaces'),
		// The other versions of this step its author has kept theirs against (ADR-0020).
		keptAgainst: text('kept_against'),
		// Its author chose the number its list starts with: it is kept, not given again.
		ownNumber: boolean('own_number').notNull().default(false),
		// For a new or moved step: the step it comes after (null: the first), and the places, from 0.
		afterId: uuid('after_id'),
		from: integer('from_place'),
		to: integer('to_place')
	},
	(t) => [
		primaryKey({ columns: [t.submissionId, t.place] }),
		check('submission_step_kind', sql`${t.kind} in ('edited', 'added', 'removed', 'moved')`)
	]
);

/**
 * Someone asked to agree to a submitted change, and what they said. Null answer: nothing yet, which
 * counts as agreeing at the deadline and is recorded as no response. Frozen once the change is settled.
 */
export const submissionAnswer = kairan.table(
	'submission_answer',
	{
		submissionId: uuid('submission_id')
			.notNull()
			.references(() => submission.id),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		answer: text('answer', { enum: ['agree', 'object'] }),
		// Why, for an objection.
		reason: text('reason'),
		answeredAt: instant('answered_at'),
		// Set when it was settled without counting them: they could no longer approve here by then.
		leftOut: boolean('left_out').notNull().default(false)
	},
	(t) => [
		primaryKey({ columns: [t.submissionId, t.accountId] }),
		index('submission_answer_account').on(t.accountId),
		check('submission_answer_kind', sql`${t.answer} in ('agree', 'object')`),
		check(
			'submission_answer_reason',
			sql`${t.answer} is distinct from 'object' or ${t.reason} is not null`
		)
	]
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

// The clash checker (ADR-0008, ADR-0023). A waiting line in the database, drained by a worker; what it
// finds is stored here, and each change of state still goes through `record()` with its event.

/**
 * One job in the waiting line: check a change against the others, or combine two versions, or pass on
 * a step. Added in the same transaction as the change that needs it. `changes` is a snapshot of the
 * waiting steps (the mediator's `Change[]`), cleared once done so no document text stays here.
 */
export const checkEntry = kairan.table(
	'check_entry',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		kind: text('kind', { enum: ['check', 'combine', 'pass'] }).notNull(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		submissionId: uuid('submission_id').references(() => submission.id),
		revision: integer('revision'),
		changes: jsonb('changes'),
		// A combine entry is for a found clash (this) or for a same-step clash (`sectionId`).
		foundClashId: uuid('found_clash_id').references((): AnyPgColumn => foundClash.id),
		// The step a combine is for (ADR-0020: a same-step clash is worked out from waiting changes and has
		// no table; it is known by its step). Not a foreign key: a new step has a made-up id, no section row.
		sectionId: uuid('section_id'),
		status: text('status', { enum: ['waiting', 'taken', 'done', 'failed'] }).notNull(),
		tries: integer('tries').notNull().default(0),
		notBefore: instant('not_before').notNull(),
		takenUntil: instant('taken_until'),
		// Who the pace is counted against (ADR-0023 rule 4): the owning team, never the key or any part of
		// it. Null: Kairan's own key.
		paidBy: uuid('paid_by').references(() => organization.id),
		checker: text('checker', { enum: ['practice', 'claude'] }),
		model: text('model'),
		tokensIn: integer('tokens_in').notNull().default(0),
		tokensOut: integer('tokens_out').notNull().default(0),
		ms: integer('ms').notNull().default(0),
		misquoted: integer('misquoted'),
		// Why it failed, in words that name no document text.
		error: text('error'),
		enqueuedAt: instant('enqueued_at').notNull(),
		finishedAt: instant('finished_at')
	},
	(t) => [
		index('check_entry_line').on(t.status, t.notBefore),
		index('check_entry_document').on(t.documentId),
		// The month's usage of a team, summed by when its entries finished (ADR-0040).
		index('check_entry_month').on(t.organizationId, t.finishedAt),
		// The site's month, summed over every team by when its entries finished (ADR-0040).
		index('check_entry_finished').on(t.finishedAt),
		check('check_entry_kind', sql`${t.kind} in ('check', 'combine', 'pass')`),
		check('check_entry_status', sql`${t.status} in ('waiting', 'taken', 'done', 'failed')`),
		check('check_entry_checker', sql`${t.checker} in ('practice', 'claude')`),
		check('check_entry_combine_step', sql`${t.kind} <> 'combine' or ${t.sectionId} is not null`),
		// A finished or failed entry keeps no copy of the document text (failed is final, ADR-0023).
		check(
			'check_entry_changes_cleared',
			sql`${t.status} not in ('done', 'failed') or ${t.changes} is null`
		)
	]
);

/** The checker's label for one step of a change: contradiction, wording or addition. */
export const finding = kairan.table(
	'finding',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		checkId: uuid('check_id')
			.notNull()
			.references(() => checkEntry.id),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		submissionId: uuid('submission_id').references(() => submission.id),
		// Not a foreign key: a removed step is gone from `section`.
		sectionId: uuid('section_id').notNull(),
		label: text('label', { enum: ['contradiction', 'wording', 'addition'] }).notNull(),
		practice: boolean('practice').notNull().default(false),
		at: instant('at').notNull()
	},
	(t) => [
		index('finding_document').on(t.documentId),
		check('finding_label', sql`${t.label} in ('contradiction', 'wording', 'addition')`)
	]
);

/** Two texts the checker found that cannot both be followed, each side quoted exactly. */
export const foundClash = kairan.table(
	'found_clash',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		checkId: uuid('check_id')
			.notNull()
			.references(() => checkEntry.id),
		submissionId: uuid('submission_id').references(() => submission.id),
		revision: integer('revision'),
		sectionId: uuid('section_id').notNull(),
		text: text('text').notNull(),
		quote: text('quote').notNull(),
		otherSubmissionId: uuid('other_submission_id').references(() => submission.id),
		otherSectionId: uuid('other_section_id').notNull(),
		otherText: text('other_text').notNull(),
		otherQuote: text('other_quote').notNull(),
		why: text('why').notNull(),
		practice: boolean('practice').notNull().default(false),
		status: text('status', { enum: ['open', 'settled', 'dismissed'] }).notNull(),
		closedAt: instant('closed_at'),
		// An actor label or an account id, never a person's name.
		closedBy: text('closed_by'),
		closeReason: text('close_reason')
	},
	(t) => [
		index('found_clash_document').on(t.documentId),
		check('found_clash_status', sql`${t.status} in ('open', 'settled', 'dismissed')`),
		check(
			'found_clash_change_revision',
			sql`${t.submissionId} is null or ${t.revision} is not null`
		)
	]
);

/** One side of a found clash: whoever wrote it (or nobody), and what they answered. */
export const foundClashSide = kairan.table(
	'found_clash_side',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		clashId: uuid('clash_id')
			.notNull()
			.references(() => foundClash.id),
		// Null: a step whose last editor has left belongs to nobody. That is why this table has an `id`
		// key and a unique index, not a composite key on (clash, account): key columns cannot be null.
		accountId: uuid('account_id').references(() => account.id),
		role: text('role', { enum: ['change', 'other'] }).notNull(),
		answer: text('answer', { enum: ['kept', 'accepted', 'combined', 'not_a_clash'] }),
		reason: text('reason'),
		// The text this side saw when it answered.
		seen: text('seen'),
		answeredAt: instant('answered_at')
	},
	(t) => [
		uniqueIndex('found_clash_side_account').on(t.clashId, t.accountId),
		index('found_clash_side_account_only').on(t.accountId),
		check('found_clash_side_role', sql`${t.role} in ('change', 'other')`),
		check(
			'found_clash_side_answer',
			sql`${t.answer} in ('kept', 'accepted', 'combined', 'not_a_clash')`
		)
	]
);

/** Words the checker offers: a better wording, a combined version, or a pass on a step. Only advice. */
export const suggestion = kairan.table(
	'suggestion',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		kind: text('kind', { enum: ['wording', 'combined', 'pass'] }).notNull(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		submissionId: uuid('submission_id').references(() => submission.id),
		sectionId: uuid('section_id'),
		foundClashId: uuid('found_clash_id').references(() => foundClash.id),
		seen: text('seen'),
		baseVersion: integer('base_version'),
		text: text('text').notNull(),
		practice: boolean('practice').notNull().default(false),
		state: text('state', { enum: ['offered', 'taken', 'ignored'] }).notNull(),
		at: instant('at').notNull()
	},
	(t) => [
		index('suggestion_document').on(t.documentId),
		check('suggestion_kind', sql`${t.kind} in ('wording', 'combined', 'pass')`),
		check('suggestion_state', sql`${t.state} in ('offered', 'taken', 'ignored')`)
	]
);

// Agents and live notices (Phase 3). Everything below is bookkeeping written outside `record()`, except
// `notice`, whose rows are written by `record()` in the same transaction as the entry they are about.

/**
 * A key a person gave an agent. Only the SHA-256 of the key is stored (hex), and it is shown once.
 * `marker` is the last notice the agent was given: `get_updates` moves it.
 */
export const agentToken = kairan.table(
	'agent_token',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		name: text('name').notNull(),
		fingerprint: text('fingerprint').notNull().unique(),
		createdAt: instant('created_at').notNull(),
		lastUsedAt: instant('last_used_at'),
		withdrawnAt: instant('withdrawn_at'),
		marker: bigint('marker', { mode: 'number' }).notNull().default(0)
	},
	(t) => [
		index('agent_token_account').on(t.accountId),
		uniqueIndex('agent_token_name')
			.on(t.accountId, sql`lower(${t.name})`)
			.where(sql`${t.withdrawnAt} is null`),
		check('agent_token_name_length', sql`char_length(${t.name}) between 1 and 60`),
		check('agent_token_fingerprint', sql`${t.fingerprint} ~ '^[0-9a-f]{64}$'`)
	]
);

/**
 * What happened, told to one person about one document: written by `record()` with the entry it is about.
 * It holds no document text. The marks (`readAt` and the rest) are bookkeeping, written outside `record()`.
 */
export const notice = kairan.table(
	'notice',
	{
		id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		organizationId: uuid('organization_id')
			.notNull()
			.references(() => organization.id),
		// The entry it is about. Not a foreign key, so that nothing refers to the record's rows and it stays
		// something nobody can truncate (drizzle/0001_event_append_only.sql); `record()` writes both at once.
		eventId: bigint('event_id', { mode: 'number' }).notNull(),
		kind: text('kind').notNull(),
		// Needs this person: a round asking them, a clash with their change, an objection to or the return of it.
		needsYou: boolean('needs_you').notNull(),
		// Not a foreign key: a notice only points at the change, and holds nothing of it.
		submissionId: uuid('submission_id'),
		deadline: instant('deadline'),
		// False when the person moved this kind to the daily summary: no signal goes out for it.
		live: boolean('live').notNull().default(true),
		// The entry's own clock, which a round closed late carries back in time: never when the notice was written.
		at: instant('at').notNull(),
		// When the notice was written. The email's 15-minute and 24-hour windows count from here.
		createdAt: instant('created_at').notNull().defaultNow(),
		readAt: instant('read_at'),
		pickedUpAt: instant('picked_up_at'),
		emailedAt: instant('emailed_at'),
		summarisedAt: instant('summarised_at')
	},
	(t) => [
		index('notice_account').on(t.accountId, t.id),
		index('notice_document').on(t.documentId),
		// What each scheduled run looks at: the few notices that need someone and nobody has picked up, and the
		// few collected for the daily summary. Without these each run would read the whole table.
		index('notice_unpicked')
			.on(t.createdAt)
			.where(
				sql`${t.needsYou} and ${t.emailedAt} is null and ${t.pickedUpAt} is null and ${t.readAt} is null`
			),
		index('notice_daily')
			.on(t.createdAt)
			.where(sql`not ${t.live} and ${t.summarisedAt} is null`),
		check('notice_kind', sql`${t.kind} in (${kindList})`)
	]
);

/** How one person wants one kind of notice: live or in the daily summary, with or without an email. */
export const noticeSetting = kairan.table(
	'notice_setting',
	{
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		kind: text('kind').notNull(),
		daily: boolean('daily').notNull().default(false),
		email: boolean('email').notNull().default(true)
	},
	(t) => [
		primaryKey({ columns: [t.accountId, t.kind] }),
		check('notice_setting_kind', sql`${t.kind} in (${kindList})`),
		// "Needs your answer", "needs your decision" and "a clash with your change" always come live, and the
		// first two always by email.
		check(
			'notice_setting_live',
			sql`not ${t.daily} or ${t.kind} not in ('needs_answer', 'owner_decision', 'clash_with_yours')`
		),
		check(
			'notice_setting_email',
			sql`${t.email} or ${t.kind} not in ('needs_answer', 'owner_decision')`
		)
	]
);

/**
 * A section past its freshness window that Kairan asked one person to confirm (ADR-0038). Written by
 * `record()` with its `section.freshness_asked` entry; closed, in effect, when a later entry for the section
 * (a confirmation or an official change) is newer: an ask is open while the section's `reviewed_at` is not after
 * `asked_at`. It holds no event id, because `record()` writes the entries after the change. Not foreign keys, as with notice: it holds nothing of the text.
 */
export const freshnessAsk = kairan.table(
	'freshness_ask',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		documentId: uuid('document_id').notNull(),
		organizationId: uuid('organization_id').notNull(),
		sectionId: uuid('section_id').notNull(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		askedAt: instant('asked_at').notNull()
	},
	(t) => [
		index('freshness_ask_section').on(t.sectionId, t.askedAt),
		index('freshness_ask_account').on(t.accountId, t.documentId)
	]
);

/** A reminder that went out before a deadline: one for each person, document and deadline. */
export const reminderSent = kairan.table(
	'reminder_sent',
	{
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		deadline: instant('deadline').notNull(),
		sentAt: instant('sent_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.accountId, t.documentId, t.deadline] })]
);

/** The emails a computer would have sent: the laptop's stand-in for a mail service, read on /dev/outbox. */
export const emailOutbox = kairan.table('email_outbox', {
	id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
	toAddress: text('to_address').notNull(),
	subject: text('subject').notNull(),
	body: text('body').notNull(),
	link: text('link').notNull(),
	createdAt: instant('created_at').notNull()
});

/**
 * A request for access (ADR-0044). Anyone may ask, with an email, a role and a team name; a site admin approves
 * or declines it. An approval's link, kept only as the SHA-256 of its token, lets that address finish signing up
 * and starts a new team named from the request, with them as its owner. One waiting request per address.
 */
export const accessRequest = kairan.table(
	'access_request',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		// Trimmed and lowercased, as an account's.
		email: text('email').notNull(),
		role: text('role').notNull(),
		teamName: text('team_name').notNull(),
		askedAt: instant('asked_at').notNull(),
		// When the same address asked again and changed its waiting request: the admin sees it was changed.
		changedAt: instant('changed_at'),
		status: text('status').notNull().default('waiting'),
		decidedAt: instant('decided_at'),
		decidedBy: uuid('decided_by').references(() => account.id),
		linkHash: text('link_hash'),
		linkExpiresAt: instant('link_expires_at'),
		usedAt: instant('used_at'),
		// The team the link started, once it was used.
		organizationId: uuid('organization_id').references(() => organization.id)
	},
	(t) => [
		index('access_request_email').on(t.email),
		uniqueIndex('access_request_one_waiting')
			.on(t.email)
			.where(sql`${t.status} = 'waiting'`),
		uniqueIndex('access_request_link').on(t.linkHash),
		check('access_request_status', sql`${t.status} in ('waiting', 'approved', 'declined')`),
		check('access_request_decided', sql`(${t.status} = 'waiting') = (${t.decidedAt} is null)`),
		check('access_request_link', sql`${t.linkHash} is null or ${t.status} = 'approved'`),
		// A link always has its expiry, and an expiry always its link.
		check(
			'access_request_link_expiry',
			sql`(${t.linkHash} is null) = (${t.linkExpiresAt} is null)`
		),
		check('access_request_used', sql`${t.usedAt} is null or ${t.organizationId} is not null`)
	]
);

/**
 * A solo document's public, read-only link (ADR-0044): anyone who has it reads the title and official text. Only
 * the SHA-256 of its token is stored. At most one is live per document; stopping it ends it at once. A trigger
 * (migration 0021) refuses one for a team's document.
 */
export const documentLink = kairan.table(
	'document_link',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => document.id),
		tokenHash: text('token_hash').notNull(),
		madeAt: instant('made_at').notNull(),
		stoppedAt: instant('stopped_at')
	},
	(t) => [
		uniqueIndex('document_link_token').on(t.tokenHash),
		uniqueIndex('document_link_one_live')
			.on(t.documentId)
			.where(sql`${t.stoppedAt} is null`)
	]
);

/**
 * A Google or GitHub account that signs in to a Kairan account (ADR-0045), keyed on the provider's stable id
 * (Google's sub, GitHub's numeric id), never on the email. One Kairan account per provider account, and at most
 * one of each provider per Kairan account. No provider token, name or picture is kept.
 */
export const signInLink = kairan.table(
	'sign_in_link',
	{
		provider: text('provider').notNull(),
		subject: text('subject').notNull(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => account.id),
		// The verified email the provider gave when it was linked.
		email: text('email').notNull(),
		linkedAt: instant('linked_at').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.provider, t.subject] }),
		uniqueIndex('sign_in_link_account').on(t.accountId, t.provider),
		check('sign_in_link_provider', sql`${t.provider} in ('google', 'github')`)
	]
);
