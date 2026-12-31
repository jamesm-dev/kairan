import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts/index.ts';
import { setDocumentPlacement, shareDocument } from '#lib/server/access/manage.ts';
import { openLocal } from '#lib/server/db/local.ts';
import { documentShare } from '#lib/server/db/schema.ts';
import type { Db, Opened } from '#lib/server/db/types.ts';
import { archiveDocument } from '#lib/server/documents/archive.ts';
import { createDocument, saveDraft } from '#lib/server/editor/index.ts';
import { ownerEdit } from '#lib/server/editor/owner.ts';
import {
	addToDepartment,
	createDepartment,
	createInvite,
	createRole,
	createTeam,
	joinWithInvite,
	removeMember,
	teamOverview
} from '#lib/server/team/index.ts';
import { downloadDocument } from './index.ts';
import { downloadVault, isTooBig, vaultChoices, VAULT_LIMITS } from './vault.ts';

const T0 = new Date('2026-12-15T09:00:00Z');
const at = (n: number) => new Date(T0.getTime() + n * 1000);
const ORIGIN = 'https://kairan.example';
/** The most a 100-document team zip may take to build, in milliseconds. */
const BUILD_BUDGET_MS = 5000;

/** A zip's files, by path, as text. */
async function open(zip: Uint8Array): Promise<Map<string, string>> {
	const loaded = await JSZip.loadAsync(zip);
	const out = new Map<string, string>();
	for (const [path, file] of Object.entries(loaded.files))
		if (!file.dir) out.set(path, await file.async('string'));
	return out;
}

/** The frontmatter of a file: each line is `key: <JSON>`; throws when it is anything else. */
function head(file: string): { fields: Record<string, unknown>; body: string } {
	const lines = file.split('\n');
	if (lines[0] !== '---') throw new Error('no frontmatter');
	const end = lines.indexOf('---', 1);
	if (end < 0) throw new Error('frontmatter never ends');
	const fields: Record<string, unknown> = {};
	for (const line of lines.slice(1, end)) {
		const m = /^([a-z]+): (.*)$/.exec(line);
		if (!m) throw new Error(`not a key and a JSON value: ${line}`);
		fields[m[1]!] = JSON.parse(m[2]!);
	}
	return { fields, body: lines.slice(end + 1).join('\n') };
}

const WIKI = /\[\[([^\]|]+?)(?:\\?\|[^\]]*)?\]\]/g;

/** F4ED1C: the checks any vault must pass. */
function expectGoodVault(files: Map<string, string>) {
	const paths = [...files.keys()];
	expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(paths.length);
	const stems = paths.map((p) => p.replace(/^.*\//, '').replace(/\.md$/, '').toLowerCase());
	expect(new Set(stems).size).toBe(stems.length);
	for (const [path, file] of files) {
		const { fields, body } = head(file);
		for (const key of ['title', 'departments', 'tags', 'updated', 'kairan'])
			expect(fields, `${path} has ${key}`).toHaveProperty(key);
		expect(typeof fields.title).toBe('string');
		expect(Array.isArray(fields.departments)).toBe(true);
		expect(Array.isArray(fields.tags)).toBe(true);
		for (const m of body.matchAll(WIKI)) {
			const target = m[1]!.trim().toLowerCase();
			expect(
				stems.filter((s) => s === target),
				`${path} links [[${m[1]}]]`
			).toHaveLength(1);
		}
	}
}

describe('TSK-873A32 TSK-F4ED1C downloading a department or the team as a vault', () => {
	let opened: Opened;
	const db = (): Db => opened.db;
	let n = 0;
	const person = async (d: Db = db()) => {
		const made = await createAccount(
			d,
			{
				email: `vault${++n}@example.com`,
				password: 'correct horse battery',
				confirm: 'correct horse battery'
			},
			T0,
			`v-${n}`
		);
		if (!made.ok) throw new Error('account not made');
		return made.account.id;
	};
	async function team(name: string, d: Db = db()) {
		const owner = await person(d);
		const made = await createTeam(d, owner, name, T0);
		if (!made.ok) throw new Error(made.problem);
		const roleId = async (role: string) =>
			(await teamOverview(d, owner, T0))!.roles.find((r) => r.name === role)!.id;
		const join = async (role: string) => {
			const id = await person(d);
			const link = await createInvite(d, owner, await roleId(role), T0);
			if (!link.ok) throw new Error(link.problem);
			const joined = await joinWithInvite(d, id, link.token, T0);
			if (!joined.ok) throw new Error(joined.problem);
			return id;
		};
		const dept = async (deptName: string, role: string) => {
			const made = await createDepartment(
				d,
				owner,
				{ name: deptName, roleId: await roleId(role) },
				T0
			);
			if (!made.ok) throw new Error(made.problem);
			return made.departmentId;
		};
		const make = async (who: string, title: string, text: string, departmentIds: string[]) => {
			const m = await createDocument(d, who, { title, text, departmentIds }, at(++n));
			if (!m.ok) throw new Error(m.problem);
			return m.id;
		};
		return { owner, roleId, join, dept, make };
	}

	let w: Awaited<ReturnType<typeof build>>;
	async function build() {
		const t = await team('Vault team');
		const editor = await t.join('Editor');
		const reader = await t.join('Viewer');
		const hr = await t.dept('HR', 'Editor');
		const finance = await t.dept('Finance', 'Editor');
		await addToDepartment(db(), t.owner, hr, reader, T0);
		await addToDepartment(db(), t.owner, hr, editor, T0);
		await addToDepartment(db(), t.owner, finance, editor, T0);
		const shop = await t.make(
			editor,
			'Opening the shop',
			'1. Unlock\n\nSee [[payroll]], [[Holidays|time off]] and [[Gone away]].\n',
			[]
		);
		const payroll = await t.make(
			editor,
			'Payroll',
			'1. Run it\n\nBack to [[Opening the shop]].\n',
			[finance]
		);
		const holidays = await t.make(editor, 'Holidays', '1. Ask\n\n[[Opening the shop]]\n', [hr]);
		const both = await t.make(editor, 'Both HR and Finance', '1. Both\n', [hr, finance]);
		const secret = await t.make(editor, 'Secret', '1. Finance only\n', [finance]);
		const old = await t.make(editor, 'Old news', '1. Gone\n', []);
		const admin = await createRole(
			db(),
			t.owner,
			{ name: 'Admin', permissions: ['doc:read', 'doc:edit', 'doc:delete'] },
			T0
		);
		if (!admin.ok) throw new Error(admin.problem);
		const keeper = await t.join('Admin');
		const viewer = await t.roleId('Viewer');
		const shared = await shareDocument(
			db(),
			t.owner,
			secret,
			{ accountId: reader, roleId: viewer },
			T0
		);
		if (!shared.ok) throw new Error(shared.problem);
		const archived = await archiveDocument(db(), keeper, old, {}, at(++n));
		if (!archived.ok) throw new Error(archived.problem);
		const other = await team('Other team');
		return { ...t, editor, reader, hr, finance, shop, payroll, holidays, both, secret, old, other };
	}
	beforeAll(async () => {
		opened = await openLocal('memory://');
		w = await build();
	});
	afterAll(() => opened.close());

	const get = async (who: string, department: string | null = null) => {
		const file = await downloadVault(db(), who, department, ORIGIN);
		if (isTooBig(file)) throw new Error('too big');
		return file ? { file, files: await open(file.body as Uint8Array) } : null;
	};

	it('gives the team zip of the owner: every document in use, in folders, and no archived one', async () => {
		const zip = await get(w.owner);
		expect(zip!.file.type).toBe('application/zip');
		expect(zip!.file.name).toBe('Vault team.zip');
		expect([...zip!.files.keys()].sort()).toEqual([
			'Finance/Payroll.md',
			'Finance/Secret.md',
			'HR/Holidays.md',
			'Opening the shop.md',
			'Shared/Both HR and Finance.md'
		]);
		expectGoodVault(zip!.files);
	});

	it('holds only what the reader can read, a share alone going in Shared', async () => {
		const zip = await get(w.reader);
		expect([...zip!.files.keys()].sort()).toEqual([
			'HR/Holidays.md',
			'Opening the shop.md',
			'Shared/Both HR and Finance.md',
			'Shared/Secret.md'
		]);
		expectGoodVault(zip!.files);
		// The editor has no HR documents but Finance ones and the open one.
		const editorZip = await get(w.editor);
		expect([...editorZip!.files.keys()].some((p) => p.startsWith('Finance/'))).toBe(true);
	});

	it('writes each file as the .md download does, with links as file names', async () => {
		const zip = await get(w.owner);
		const single = await downloadDocument(db(), w.owner, w.shop, 'md', null, ORIGIN);
		const file = zip!.files.get('Opening the shop.md')!;
		// The single download writes titles; the vault writes the same file with its own names.
		expect(head(file).fields).toEqual(head(single!.body as string).fields);
		expect(file).toContain('[[Payroll]]');
		expect(file).toContain('[[Holidays|time off]]');
		expect(file).toContain('Gone away');
		expect(file).not.toContain('[[Gone away]]');
		expect(zip!.files.get('Shared/Both HR and Finance.md')).toContain(
			'title: "Both HR and Finance"'
		);
	});

	it('turns a link to a document that is not in the zip into plain text', async () => {
		const zip = await get(w.reader);
		const file = zip!.files.get('Opening the shop.md')!;
		expect(file).not.toContain('[[Payroll]]');
		expect(file).toContain('See payroll,');
		expect(file).toContain('[[Holidays|time off]]');
	});

	it('gives a department zip with its documents at the top level', async () => {
		const zip = await get(w.reader, w.hr);
		expect([...zip!.files.keys()].sort()).toEqual(['Both HR and Finance.md', 'Holidays.md']);
		expect(zip!.file.name).toBe('HR.zip');
		expectGoodVault(zip!.files);
		const owners = await get(w.owner, w.finance);
		expect([...owners!.files.keys()].sort()).toEqual([
			'Both HR and Finance.md',
			'Payroll.md',
			'Secret.md'
		]);
		expect([...owners!.files.keys()]).not.toContain('Holidays.md');
	});

	it('says no, alike, to every other asker', async () => {
		const stranger = await person();
		expect(await get(stranger)).toBeNull();
		expect(await get(w.reader, w.finance)).toBeNull(); // a department the reader is not in
		expect(await get(w.owner, 'nope')).toBeNull();
		expect(await get(w.owner, '00000000-0000-4000-8000-000000000000')).toBeNull();
		expect(await get(w.other.owner, w.hr)).toBeNull(); // another team's department
		expect(await get(w.owner, w.other.owner)).toBeNull();
		expect(await get('nope')).toBeNull();
	});

	it('offers the owner every department and a member their own', async () => {
		expect((await vaultChoices(db(), w.owner))!.departments.map((d) => d.name)).toEqual([
			'Finance',
			'HR'
		]);
		expect((await vaultChoices(db(), w.reader))!.departments.map((d) => d.name)).toEqual(['HR']);
		expect(await vaultChoices(db(), await person())).toBeNull();
	});

	it(`builds a 100-document team zip of 20 KB documents within ${BUILD_BUDGET_MS} ms, all links resolving`, async () => {
		const t = await team('Big team');
		const editor = await t.join('Editor');
		const dept = await Promise.all(['Ops', 'Sales', 'Legal'].map((d) => t.dept(d, 'Editor')));
		for (const d of dept) await addToDepartment(db(), t.owner, d, editor, T0);
		const filler = (i: number) => {
			let out = '';
			for (let j = 0; out.length < 20_000; j++)
				out += `Step ${j} of procedure ${i}: check the ${(i * 7919 + j * 104729).toString(36)} first.\n\n`;
			return out;
		};
		for (let i = 0; i < 100; i++) {
			const next = `Procedure ${String(((i + 1) % 100) + 1).padStart(3, '0')}`;
			await t.make(
				editor,
				`Procedure ${String(i + 1).padStart(3, '0')}`,
				`1. Do step ${i}\n\nNext: [[${next}]] and [[Nothing here]].\n\n${filler(i)}`,
				i % 4 === 3 ? [] : i % 4 === 2 ? [dept[0]!, dept[1]!] : [dept[i % 3]!]
			);
		}
		// Only the building is timed, not the unpacking: the quickest of three, as other tests share the
		// machine while this one runs.
		let took = Infinity;
		let file: Awaited<ReturnType<typeof downloadVault>> = null;
		for (let i = 0; i < 3; i++) {
			const started = performance.now();
			file = await downloadVault(db(), t.owner, null, ORIGIN);
			took = Math.min(took, performance.now() - started);
		}
		expect(isTooBig(file)).toBe(false);
		expect(took).toBeLessThan(BUILD_BUDGET_MS);
		const files = await open((file as { body: Uint8Array }).body);
		expect(files.size).toBe(100);
		expectGoodVault(files);
	}, 300_000);

	it('keeps a link that uses the old title of a renamed document', async () => {
		const t = await team('Rename team');
		const editor = await t.join('Editor');
		const target = await t.make(editor, 'Old Name', 'Reference.\n', []);
		await t.make(editor, 'Linker', 'See [[Old Name]] and [[old name|there]].\n', []);
		const renamed = await ownerEdit(
			db(),
			t.owner,
			target,
			{ text: 'Reference.\n', baseVersion: 1, title: 'New Name' },
			at(++n)
		);
		if (!renamed.ok) throw new Error(renamed.problem);
		const zip = await get(t.owner);
		const linker = zip!.files.get('Linker.md')!;
		expect(linker).toContain('[[New Name]]');
		expect(linker).toContain('[[New Name|there]]');
		expectGoodVault(zip!.files);
	});

	it('keeps an old-title link after a document whose code block is never closed', async () => {
		const t = await team('Fence team');
		const editor = await t.join('Editor');
		await t.make(editor, 'A fenced note', '# A\n\n```js\nlet x = 1;\n', []);
		const target = await t.make(editor, 'First Name', 'Reference.\n', []);
		await t.make(editor, 'Z linker', 'See [[First Name]].\n', []);
		const renamed = await ownerEdit(
			db(),
			t.owner,
			target,
			{ text: 'Reference.\n', baseVersion: 1, title: 'Second Name' },
			at(++n)
		);
		if (!renamed.ok) throw new Error(renamed.problem);
		const zip = await get(t.owner);
		expect(zip!.files.get('Z linker.md')).toContain('[[Second Name]]');
		expectGoodVault(zip!.files);
	});

	it('files a document read only through a share under Shared, even for a department member without doc:read', async () => {
		const t = await team('Share team');
		const editor = await t.join('Editor');
		const blind = await createRole(db(), t.owner, { name: 'Nothing', permissions: [] }, T0);
		if (!blind.ok) throw new Error(blind.problem);
		const reader = await t.join('Viewer');
		const ops = await t.dept('Ops', 'Nothing');
		await addToDepartment(db(), t.owner, ops, reader, T0);
		const id = await t.make(editor, 'Ops note', 'Only by share.\n', []);
		const placed = await setDocumentPlacement(
			db(),
			t.owner,
			id,
			{ departmentIds: [ops], confirmed: true },
			T0
		);
		if (!placed.ok) throw new Error(placed.problem);
		// The document is in Ops and the reader is in Ops, whose role cannot read: only a share reads it.
		await db()
			.insert(documentShare)
			.values({
				documentId: id,
				accountId: reader,
				roleId: await t.roleId('Viewer'),
				createdAt: T0
			});
		const zip = await get(reader);
		expect([...zip!.files.keys()]).toEqual(['Shared/Ops note.md']);
	});

	it('gives nothing to a removed member', async () => {
		const t = await team('Leaving team');
		const gone = await t.join('Viewer');
		await t.make(await t.join('Editor'), 'Anything', 'Text.\n', []);
		expect(await get(gone)).not.toBeNull();
		const removed = await removeMember(db(), t.owner, gone, T0);
		if (!removed.ok) throw new Error(removed.problem);
		expect(await get(gone)).toBeNull();
	});

	it('holds official text only: a saved draft never goes in', async () => {
		const t = await team('Draft team');
		const editor = await t.join('Editor');
		const id = await t.make(editor, 'With a draft', 'Official words.\n', []);
		const saved = await saveDraft(
			db(),
			editor,
			id,
			{ text: 'Official words.\n\nZEBRAMARKER draft words.\n', baseVersion: 1 },
			at(++n)
		);
		if (!saved.ok) throw new Error(saved.problem);
		for (const who of [t.owner, editor]) {
			const zip = await get(who);
			expect([...zip!.files.values()].some((f) => f.includes('Official words'))).toBe(true);
			expect([...zip!.files.values()].some((f) => f.includes('ZEBRAMARKER'))).toBe(false);
		}
	});

	it('refuses, in its own words and not as a 404, a vault past a limit', async () => {
		const ask = (limits: Partial<typeof VAULT_LIMITS>) =>
			downloadVault(db(), w.owner, null, ORIGIN, { ...VAULT_LIMITS, ...limits });
		for (const limits of [{ documents: 2 }, { textBytes: 10 }, { zipBytes: 10 }])
			expect(isTooBig(await ask(limits))).toBe(true);
		expect(isTooBig(await ask({}))).toBe(false);
		// One department fits under a limit the whole team does not.
		const small = await downloadVault(db(), w.owner, w.hr, ORIGIN, {
			...VAULT_LIMITS,
			documents: 2
		});
		expect(isTooBig(small)).toBe(false);
	});
});
