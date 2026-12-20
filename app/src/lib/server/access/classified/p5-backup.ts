import type { Classified } from '#lib/server/actions.fixture.ts';

/**
 * Phase 5, S2: the full copy of a team. Making one is an action of the team owner (it is recorded, counts only).
 * `backup/columns`, `backup/format` and `backup/restore` are left out of the modules like the other helpers: the
 * first two only name columns and read and write a file, and the restore is a command run by whoever runs
 * Kairan, which adds rows already recorded and writes no entry of its own (ADR-0039 rule 6).
 */
export const classified: Classified = {
	modules: {
		'backup/export': () => import('#lib/server/backup/export.ts')
	},
	ACTIONS: ['backup/export.makeFullCopy'],
	READS: ['backup/export.rowsOf', 'backup/export.tableOf', 'backup/export.sizeOf'],
	NOT_ACTION_MODULES: {
		'backup/format':
			'reads and writes the copy’s file and signs it; its only .update( is a hash being fed, and it touches no table, ADR-0039',
		'backup/restore':
			'the restore command’s one writer: it only adds the rows of a signed copy, already recorded, to a database nobody uses yet, and writes no entry of its own, ADR-0039 rule 6'
	}
};
