import { fileStem, folderName, FILE_EXTENSION } from './names.ts';

/** The folder for documents in several departments, and for those reached only by a direct share. */
export const SHARED_FOLDER = 'Shared';

/** What the layout needs to know about one document. */
export type VaultDocument = {
	/** Any stable, unique id; it breaks ties so the same input always gives the same paths. */
	id: string;
	title: string;
	/** Names of the departments the document is in (empty when in none). */
	departments: string[];
	/** True when the person reaches it only through a direct share, not through a department. */
	sharedOnly: boolean;
};

/**
 * `team`: a folder per department. `department`: one department's zip, so its documents sit at the
 * top level without a folder around them.
 */
export type VaultScope = 'team' | 'department';

export type VaultEntry = { id: string; path: string; stem: string };

function byCodeUnits(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Hands out names that are unique ignoring case, adding ` (2)`, ` (3)`… to later ones. */
function uniqueIn(taken: Set<string>, base: string, ext: string): string {
	let candidate = base + ext;
	for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`;
	taken.add(candidate.toLowerCase());
	return candidate;
}

/**
 * Where each document goes in a download zip, as relative paths with `/` separators:
 *
 * - a document reached only by a share: `Shared/<file>`
 * - a document in several departments (team zip): `Shared/<file>`
 * - a document in one department (team zip): `<Department>/<file>`
 * - a document in none, or any document in a department zip: `<file>`
 *
 * Names that collide after cleaning, ignoring case, get ` (2)`, ` (3)`… in order of document id, so
 * the result does not depend on the order of `docs`. Entries come back in the order of `docs`.
 */
export function vaultLayout(docs: VaultDocument[], scope: VaultScope): VaultEntry[] {
	const folderTaken = new Set<string>([SHARED_FOLDER.toLowerCase()]);
	const folderOf = new Map<string, string>();
	const folderNames = new Set<string>();
	// Only a document that sits in exactly one department folder asks for that folder.
	const inOneFolder = (d: VaultDocument) =>
		scope === 'team' && !d.sharedOnly && new Set(d.departments).size === 1;
	const names = [...new Set(docs.filter(inOneFolder).flatMap((d) => d.departments))].sort(
		byCodeUnits
	);
	for (const name of names) {
		const folder = uniqueIn(folderTaken, folderName(name), '');
		folderOf.set(name, folder);
		folderNames.add(folder.toLowerCase());
	}

	const place = (doc: VaultDocument): string => {
		if (doc.sharedOnly) return SHARED_FOLDER;
		if (scope === 'department') return '';
		const unique = [...new Set(doc.departments)];
		if (unique.length > 1) return SHARED_FOLDER;
		return unique.length === 1 ? (folderOf.get(unique[0]!) ?? '') : '';
	};

	// One set of stems for the whole vault, so `[[stem]]` means one file in Obsidian.
	const stems = new Set<string>();
	const result = new Map<string, VaultEntry>();
	for (const doc of [...docs].sort((a, b) => byCodeUnits(a.id, b.id))) {
		const folder = place(doc);
		const base = fileStem(doc.title);
		let stem = base;
		for (let n = 2; ; n++) {
			const clash =
				stems.has(stem.toLowerCase()) ||
				// A top-level file must not share a name with a department folder (`Notes.md`).
				(folder === '' && folderNames.has((stem + FILE_EXTENSION).toLowerCase()));
			if (!clash) break;
			stem = `${base} (${n})`;
		}
		stems.add(stem.toLowerCase());
		const file = stem + FILE_EXTENSION;
		result.set(doc.id, { id: doc.id, path: folder === '' ? file : `${folder}/${file}`, stem });
	}
	return docs.map((d) => result.get(d.id)!);
}
