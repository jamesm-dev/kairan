import { describe, expect, it } from 'vitest';
import { vaultLayout, type VaultDocument } from './vault.ts';

function doc(
	id: string,
	title: string,
	departments: string[] = [],
	sharedOnly = false
): VaultDocument {
	return { id, title, departments, sharedOnly };
}

const paths = (docs: VaultDocument[], scope: 'team' | 'department' = 'team') =>
	vaultLayout(docs, scope).map((e) => e.path);

describe('zip folder layout (tsk-873a32)', () => {
	it('puts a folder per department, none at the top, and shares in Shared', () => {
		expect(
			paths([
				doc('1', 'Opening', ['Front of house']),
				doc('2', 'Policies'),
				doc('3', 'Fridge log', ['Kitchen']),
				doc('4', 'Cross-training', ['Kitchen', 'Front of house']),
				doc('5', 'Guest note', [], true),
				doc('6', 'Shared kitchen note', ['Kitchen'], true)
			])
		).toEqual([
			'Front of house/Opening.md',
			'Policies.md',
			'Kitchen/Fridge log.md',
			'Shared/Cross-training.md',
			'Shared/Guest note.md',
			'Shared/Shared kitchen note.md'
		]);
	});

	it('puts a department zip at the top level, apart from shares', () => {
		expect(
			paths([doc('1', 'Opening', ['Kitchen']), doc('2', 'Extra', ['Kitchen'], true)], 'department')
		).toEqual(['Opening.md', 'Shared/Extra.md']);
	});

	it('suffixes collisions in order of id, whatever the input order', () => {
		const a = doc('a', 'Opening?');
		const b = doc('b', 'opening');
		const c = doc('c', 'Opening');
		const forward = vaultLayout([a, b, c], 'team');
		const backward = vaultLayout([c, b, a], 'team');
		expect(forward.map((e) => e.path)).toEqual(['Opening.md', 'opening (2).md', 'Opening (3).md']);
		expect(Object.fromEntries(backward.map((e) => [e.id, e.path]))).toEqual(
			Object.fromEntries(forward.map((e) => [e.id, e.path]))
		);
		expect(forward.map((e) => e.stem)).toEqual(['Opening', 'opening (2)', 'Opening (3)']);
	});

	it('gives the same paths for the same input', () => {
		const docs = [doc('1', 'A', ['X']), doc('2', 'A', ['X']), doc('3', 'CON', ['Y'])];
		expect(vaultLayout(docs, 'team')).toEqual(vaultLayout(structuredClone(docs), 'team'));
	});

	it('keeps colliding folders and a department called like Shared apart', () => {
		const result = paths([
			doc('1', 'One', ['Ops?']),
			doc('2', 'Two', ['ops']),
			doc('3', 'Three', ['Shared?'])
		]);
		expect(result).toEqual(['Ops/One.md', 'ops (2)/Two.md', 'Shared (2)/Three.md']);
	});

	it('returns unique, relative, safe paths for hostile titles', () => {
		const titles = [
			'../x',
			'/x',
			'C:\\x',
			'CON',
			'con',
			'a/b',
			'a:b',
			'..',
			'...',
			'x'.repeat(400)
		];
		const result = paths(titles.map((t, i) => doc(String(i), t, i % 2 ? ['D/..'] : [])));
		expect(new Set(result.map((p) => p.toLowerCase())).size).toBe(result.length);
		for (const path of result) {
			expect(path).not.toMatch(/^\/|\\|:|\.\.|\/\//);
			expect(path.split('/').length).toBeLessThanOrEqual(2);
		}
	});

	it('keeps every stem unique across the whole vault', () => {
		const result = vaultLayout(
			[doc('1', 'x'), doc('2', 'X', ['D']), doc('3', 'x', [], true), doc('4', 'x', ['D', 'E'])],
			'team'
		);
		const stems = result.map((e) => e.stem.toLowerCase());
		expect(new Set(stems).size).toBe(stems.length);
		expect(result.map((e) => e.path)).toEqual([
			'x.md',
			'D/X (2).md',
			'Shared/x (3).md',
			'Shared/x (4).md'
		]);
	});

	it('keeps a top-level file apart from a department folder called like it', () => {
		const result = paths([doc('1', 'Notes'), doc('2', 'Other', ['Notes.md'])]);
		expect(result[0]).not.toBe('Notes.md');
		expect(result[1]).toBe('Notes.md/Other.md');
		expect(new Set(result.map((p) => p.split('/')[0]!.toLowerCase())).size).toBe(2);
	});

	it('makes folders only for departments that hold a document alone', () => {
		const result = paths([
			doc('1', 'A', ['Kitchen', 'Bar']),
			doc('2', 'B', ['Kitchen'], true),
			doc('3', 'C', ['Bar'])
		]);
		expect(result).toEqual(['Shared/A.md', 'Shared/B.md', 'Bar/C.md']);
	});

	it('handles no documents', () => {
		expect(vaultLayout([], 'team')).toEqual([]);
	});
});
