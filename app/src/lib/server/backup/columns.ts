/**
 * The written list behind the full copy of a team (ADR-0039 rules 3 and 4): for every table, which columns are
 * copied and which are left out, and for the record, which of each entry's words are copied by its type. Nothing
 * is copied by default: a table, column or kind of entry the database gains that is in neither list stops
 * `columns.test.ts`, so a private one added later is never copied without someone deciding it here.
 *
 * Names are the database's own (snake_case). This file holds only names: the export reads rows through it, and
 * the restore refuses any file that holds a column or a kind of entry it does not list.
 */

/** Which rows of a table belong to the team. */
export type Scope =
	/** The team's own row. */
	| { self: 'id' }
	/** Rows with the team's id in this column. */
	| { org: string }
	/** Rows of a parent table that are the team's: this column holds the parent's id. */
	| { via: string; parent: string }
	/** The people of the team, past and present, and anyone a copied row points at. */
	| { people: true }
	/** The record: entries about the team, and entries about its documents. */
	| { record: true };

export type TableCopy = {
	table: string;
	scope: Scope;
	/** The primary key, in order: a row of the copy is found by it. */
	key: string[];
	/** Copied, in the order the file writes them. */
	columns: string[];
	/** Left out, each for a reason a person can read. */
	leftOut: Record<string, string>;
	/** Written with this value on restore, in place of a column that is left out and cannot be empty. */
	restoredAs?: Record<string, string>;
	/** Written empty on restore and set after every table is there: the column points at a later table. */
	later?: string[];
	/**
	 * Only rows with one of these values in this column are copied; the rows with any other value are left out
	 * whole, not only their words. `leftOut` gives each value the database allows and the copy leaves out, with
	 * its reason, and `columns.test.ts` checks the two lists against the schema, so a value the database gains
	 * later is left out until someone decides here.
	 */
	only?: { column: string; values: string[]; leftOut: Record<string, string> };
};

/** The tables are listed in the order a restore can write them: every row's references come first. */
export const COPIED: TableCopy[] = [
	{
		table: 'account',
		scope: { people: true },
		key: ['id'],
		columns: ['id', 'email', 'created_at', 'deleted_at'],
		leftOut: {
			password_hash: 'a password, however it is stored, never leaves the site',
			email_verified_at:
				'whether Google or GitHub showed the email to be the person’s own: shown again on the restored site, as its links are connected again',
			site_admin:
				'whoever runs Kairan, made so by a command on the site: never carried by a team’s copy'
		},
		restoredAs: { password_hash: '' }
	},
	{
		table: 'organization',
		scope: { self: 'id' },
		key: ['id'],
		columns: ['id', 'name', 'owner_account_id', 'created_at', 'gated', 'check_cap_cents'],
		leftOut: {}
	},
	{
		table: 'role',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: ['id', 'organization_id', 'name', 'built_in', 'created_at'],
		leftOut: {}
	},
	{
		table: 'role_permission',
		scope: { via: 'role_id', parent: 'role' },
		key: ['role_id', 'permission'],
		columns: ['role_id', 'permission'],
		leftOut: {}
	},
	{
		table: 'membership',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: ['id', 'organization_id', 'account_id', 'role_id', 'label', 'joined_at', 'removed_at'],
		leftOut: {}
	},
	{
		table: 'department',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: ['id', 'organization_id', 'name', 'role_id', 'created_at', 'gated'],
		leftOut: {}
	},
	{
		table: 'department_member',
		scope: { via: 'department_id', parent: 'department' },
		key: ['department_id', 'account_id'],
		columns: ['department_id', 'account_id'],
		leftOut: {}
	},
	{
		table: 'document',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: [
			'id',
			'title',
			'organization_id',
			'created_at',
			'version',
			'round_every_hours',
			'answer_hours',
			'archived_at',
			'owner_account_id',
			'sign_off',
			'fresh_days'
		],
		leftOut: {}
	},
	{
		table: 'document_department',
		scope: { via: 'document_id', parent: 'document' },
		key: ['document_id', 'department_id'],
		columns: ['document_id', 'department_id'],
		leftOut: {}
	},
	{
		table: 'document_share',
		scope: { via: 'document_id', parent: 'document' },
		key: ['document_id', 'account_id'],
		columns: ['document_id', 'account_id', 'role_id', 'created_at'],
		leftOut: {}
	},
	{
		table: 'section',
		scope: { via: 'document_id', parent: 'document' },
		key: ['id'],
		columns: ['id', 'document_id', 'position', 'kind', 'text', 'reviewed_at'],
		leftOut: {}
	},
	{
		table: 'submission',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: [
			'id',
			'document_id',
			'organization_id',
			'account_id',
			'status',
			'base_version',
			'text',
			'reason',
			'submitted_at',
			'revision',
			'revised_at',
			'revision_reason',
			'renumbered',
			'out_at',
			'deadline',
			'held_at',
			'owner_due_at',
			'settled_at',
			'back_why',
			'handled_at'
		],
		leftOut: {}
	},
	{
		table: 'submission_step',
		scope: { via: 'submission_id', parent: 'submission' },
		key: ['submission_id', 'place'],
		columns: [
			'submission_id',
			'place',
			'kind',
			'section_id',
			'before',
			'after',
			'words',
			'makes',
			'replaces',
			'kept_against',
			'own_number',
			'after_id',
			'from_place',
			'to_place'
		],
		leftOut: {}
	},
	{
		table: 'submission_answer',
		scope: { via: 'submission_id', parent: 'submission' },
		key: ['submission_id', 'account_id'],
		columns: ['submission_id', 'account_id', 'answer', 'reason', 'answered_at', 'left_out'],
		leftOut: {}
	},
	{
		table: 'check_entry',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: [
			'id',
			'kind',
			'document_id',
			'organization_id',
			'submission_id',
			'revision',
			'changes',
			'found_clash_id',
			'section_id',
			'status',
			'tries',
			'not_before',
			'taken_until',
			'paid_by',
			'checker',
			'model',
			'tokens_in',
			'tokens_out',
			'ms',
			'misquoted',
			'error',
			'enqueued_at',
			'finished_at'
		],
		leftOut: {},
		// A found clash points back at the check that found it, and the check at the clash it combines.
		later: ['found_clash_id']
	},
	{
		table: 'found_clash',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: [
			'id',
			'document_id',
			'organization_id',
			'check_id',
			'submission_id',
			'revision',
			'section_id',
			'text',
			'quote',
			'other_submission_id',
			'other_section_id',
			'other_text',
			'other_quote',
			'why',
			'practice',
			'status',
			'closed_at',
			'closed_by',
			'close_reason'
		],
		leftOut: {}
	},
	{
		table: 'found_clash_side',
		scope: { via: 'clash_id', parent: 'found_clash' },
		key: ['id'],
		columns: ['id', 'clash_id', 'account_id', 'role', 'answer', 'reason', 'seen', 'answered_at'],
		leftOut: {}
	},
	{
		table: 'finding',
		scope: { via: 'document_id', parent: 'document' },
		key: ['id'],
		columns: [
			'id',
			'check_id',
			'document_id',
			'submission_id',
			'section_id',
			'label',
			'practice',
			'at'
		],
		leftOut: {}
	},
	{
		// The combined versions and wording passes everyone who can edit the document sees are copied. A wording
		// suggestion belongs to one person (a waiting change's author, an official line's last editor): its rows
		// are left out whole (ADR-0039 rule 4).
		table: 'suggestion',
		scope: { via: 'document_id', parent: 'document' },
		key: ['id'],
		columns: [
			'id',
			'kind',
			'document_id',
			'submission_id',
			'section_id',
			'found_clash_id',
			'seen',
			'base_version',
			'text',
			'practice',
			'state',
			'at'
		],
		leftOut: {},
		only: {
			column: 'kind',
			values: ['combined', 'pass'],
			leftOut: { wording: 'a wording suggestion is made for one person, and holds their words' }
		}
	},
	{
		table: 'freshness_ask',
		scope: { org: 'organization_id' },
		key: ['id'],
		columns: ['id', 'document_id', 'organization_id', 'section_id', 'account_id', 'asked_at'],
		leftOut: {}
	},
	{
		table: 'event',
		scope: { record: true },
		key: ['id'],
		columns: [
			'id',
			'document_id',
			'organization_id',
			'section_id',
			'type',
			'actor_label',
			'via_agent',
			'at',
			'before',
			'after',
			'reason',
			'submission_id',
			'place',
			'agent_name'
		],
		// `before`, `after` and `reason` are copied by entry type (ENTRY_WORDS). `evidence`, the words a person gave
		// their assistant, is written empty on every entry (ADR-0039 rule 4).
		leftOut: { evidence: 'what a person said to their assistant is for that person only' }
	}
];

/** Tables the copy does not hold at all, each with the reason. */
export const NOT_COPIED: Record<string, string> = {
	job_run: 'when background jobs ran: nothing about a team',
	session: 'signed-in browsers: a secret',
	recovery_code: 'one-time codes for a lost password: a secret',
	access_reset: 'one-time links back into an account: a secret (a restore makes a new one)',
	attempt_counter: 'counts that slow down guessing: nothing to keep',
	team_key: 'the sealed team key: a secret, added again by the team owner',
	permission: 'the fixed list of permissions, written by a migration, not by a team',
	invite: 'invite links: a secret',
	invite_use: 'who used an invite link: goes with the links',
	draft: 'one person’s private draft',
	new_draft: 'one person’s private draft of a document not made yet',
	agent_token: 'an assistant’s key: a secret',
	notice: 'what each person was told: private to them, and rebuilt by what happens next',
	notice_setting: 'how each person wants to be told: private to them',
	reminder_sent: 'which reminders went to which person: private to them',
	email_outbox: 'the emails a computer would have sent: private to their readers',
	access_request:
		'requests for access, answered by whoever runs Kairan: about the site, not a team',
	document_link: 'public links to solo documents, which belong to no team',
	sign_in_link:
		'which Google or GitHub account signs in as which person: a way into an account, connected again by each person'
};

/** The words of an entry that are copied. `evidence` is never copied, for any type. */
export type Words = { before: boolean; after: boolean; reason: boolean };
const ALL: Words = { before: true, after: true, reason: true };

/**
 * Every kind of entry the record holds, and which of its words are copied. A kind not here is not copied: the
 * export refuses to make a copy of a record that holds one (the test names it first).
 */
export const ENTRY_WORDS: Record<string, Words> = Object.fromEntries(
	[
		'access.reset_made',
		'access.reset_used',
		'access.reset_withdrawn',
		'change.agreed',
		'change.answered',
		'change.back',
		'change.checked',
		'change.held',
		'change.left_out',
		'change.out',
		'change.overridden',
		'change.owner_approved',
		'change.owner_asked',
		'change.owner_rejected',
		'change.revised',
		'change.silent',
		'change.submitted',
		'change.taken_back',
		'clash.accepted',
		'clash.asked',
		'clash.combine_asked',
		'clash.combined',
		'clash.dropped',
		'clash.found',
		'clash.kept',
		'clash.not_a_clash',
		'clash.settled',
		'department.created',
		'department.deleted',
		'department.member_added',
		'department.member_removed',
		'department.updated',
		'document.archived',
		'document.converted',
		'document.created',
		'document.freshness',
		'document.link_off',
		'document.link_on',
		'document.owner_edited',
		'document.owner_set',
		'document.placed',
		'document.renamed',
		'document.restored',
		'document.rounds',
		'document.share_changed',
		'document.shared',
		'document.sign_off',
		'document.unshared',
		'gate.switched',
		'invite.created',
		'invite.withdrawn',
		'key.added',
		'key.failed',
		'key.removed',
		'key.replaced',
		'key.working',
		'line.reopened',
		'member.joined',
		'member.left',
		'member.removed',
		'member.role_changed',
		'role.created',
		'role.deleted',
		'role.updated',
		'section.added',
		'section.confirmed',
		'section.edited',
		'section.freshness_asked',
		'section.moved',
		'section.removed',
		'team.backup_made',
		'team.cap_set',
		'team.created',
		'team.renamed'
	].map((type) => [type, ALL])
);
// The entries about a suggestion (ADR-0039 rule 4): kept, so History and the line record read the same, with the
// words a wording suggestion carried written empty. A suggestion is made for one person, and these hold its words.
for (const type of ['suggestion.offered', 'suggestion.taken', 'suggestion.ignored'])
	ENTRY_WORDS[type] = { before: false, after: false, reason: true };

/**
 * Strings that look like a kind of entry (`word.word`) in the code and are not one. The test that looks for
 * unlisted kinds skips these, each for a reason.
 */
export const NOT_ENTRY_TYPES: Record<string, string> = {
	'board.db': 'the project board file',
	'counted.bytes': 'a field name',
	'draft.touched': 'a field name',
	'env.ts': 'a file name',
	'event.place': 'a field name',
	'found.ts': 'a file name',
	'index.ts': 'a file name',
	'leaving.ts': 'a file name',
	'locals.member': 'a field name',
	'markdown.css': 'a file name',
	'move.from': 'a field name',
	'notice.at': 'a field name',
	'realtime.send': 'a database function',
	'settling.ts': 'a file name',
	'state.json': 'a file name',
	'submission.back_why': 'a column name',
	'submission.renumbered': 'a column name',
	'team_key.failed_at': 'a column name',
	'team_key.provider': 'a column name'
};

/** The words of one entry as the copy holds them: those the list says, and never `evidence`. */
export function copiedWords<
	T extends { type: string; before: string | null; after: string | null; reason: string | null }
>(row: T): T & { evidence: null } {
	const words = ENTRY_WORDS[row.type];
	if (!words) throw new Error(`No rule says which words of a "${row.type}" entry are copied.`);
	return {
		...row,
		before: words.before ? row.before : null,
		after: words.after ? row.after : null,
		reason: words.reason ? row.reason : null,
		evidence: null
	};
}
