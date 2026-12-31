import { describe, expect, it } from 'vitest';
import { splitBlocks } from './blocks.ts';
import { applyChanges, closestEach, diffBlocks, similarity } from './diff.ts';

const base = (md: string) => splitBlocks(md).map((b, i) => ({ id: `b${i}`, text: b.text }));

type Row = { name: string; base: string; draft: string; types: string[] };

const rows: Row[] = [
	{
		name: 'nothing changed',
		base: '# A\n\ntext\n\n- x\n- y\n',
		draft: '# A\n\ntext\n\n- x\n- y\n',
		types: []
	},
	{
		name: 'duplicate identical blocks, none changed',
		base: '- a\n- a\n- a\n',
		draft: '- a\n- a\n- a\n',
		types: []
	},
	{
		name: 'duplicate identical blocks, one removed',
		base: '- a\n- a\n- b\n',
		draft: '- a\n- b\n',
		types: ['remove']
	},
	{
		name: 'duplicate identical blocks, one added',
		base: '- a\n- b\n',
		draft: '- a\n- a\n- b\n',
		types: ['add']
	},
	{
		name: 'edit',
		base: '- Send the welcome email today\n- Set up accounts\n',
		draft: '- Send the welcome email tomorrow\n- Set up accounts\n',
		types: ['edit']
	},
	{
		name: 'edit plus move',
		base: '- one two three four\n- b\n- c\n',
		draft: '- b\n- c\n- one two three FIVE\n',
		types: ['edit', 'move']
	},
	{
		name: 'reorder: one block carried is one move',
		base: '- a\n- b\n- c\n- d\n',
		draft: '- d\n- a\n- b\n- c\n',
		types: ['move']
	},
	{
		name: 'swap',
		base: '- alpha\n- beta\n',
		draft: '- beta\n- alpha\n',
		types: ['move']
	},
	{
		name: 'insert a step first and renumber (tank case)',
		base: '1. Fill tank 1\n2. Fill tank 2\n3. Fill tank 3\n',
		draft: '1. Drain everything\n2. Fill tank 1\n3. Fill tank 2\n4. Fill tank 3\n',
		types: ['add', 'edit', 'edit', 'edit']
	},
	{ name: 'empty draft', base: '- a\n- b\n', draft: '', types: ['remove', 'remove'] },
	{ name: 'empty base', base: '', draft: '# A\n\ntext\n', types: ['add', 'add'] },
	{ name: 'both empty', base: '', draft: '', types: [] },
	{
		name: 'whitespace only is an edit',
		base: '- a\n- b\n',
		draft: '- a  \n- b\n',
		types: ['edit']
	},
	{
		name: 'insert at start',
		base: '- a\n- b\n',
		draft: '- new thing\n- a\n- b\n',
		types: ['add']
	},
	{
		name: 'insert at end',
		base: '- a\n- b\n',
		draft: '- a\n- b\n- zzz new\n',
		types: ['add']
	},
	{
		name: 'rewritten wholesale is remove and add',
		base: '- Laptop on day 1\n',
		draft: '- Quarterly budget review\n',
		types: ['remove', 'add']
	},
	{
		name: 'everything at once',
		base: '# Title\n\nIntro paragraph here.\n\n1. first step\n2. second step\n3. third step\n',
		draft:
			'# Title\n\n3. third step\n\n1. first step edited\n\nbrand new paragraph\n\nIntro paragraph here.\n',
		types: ['add', 'edit', 'move', 'remove']
	}
];

describe('diffBlocks (tsk-2cdc25)', () => {
	for (const r of rows) {
		it(r.name, () => {
			const b = base(r.base);
			const changes = diffBlocks(b, r.draft);
			if (r.name !== 'everything at once') {
				expect(changes.map((c) => c.type).sort()).toEqual([...r.types].sort());
			}
			// The property: applying the changes gives exactly the draft's blocks.
			expect(applyChanges(b, changes)).toEqual(splitBlocks(r.draft).map((x) => x.text));
		});
	}

	it('everything at once finds each kind of change', () => {
		const changes = diffBlocks(base(rows.at(-1)!.base), rows.at(-1)!.draft);
		const types = new Set(changes.map((c) => c.type));
		for (const t of ['add', 'edit', 'move']) expect(types).toContain(t);
	});

	it('reports positions and ids', () => {
		const b = base('- a\n- b\n');
		expect(diffBlocks(b, '- new thing\n- a\n- b\n')).toEqual([
			{ type: 'add', position: 0, text: '- new thing\n' }
		]);
		expect(diffBlocks(b, '- a\n')).toEqual([{ type: 'remove', id: 'b1', before: '- b\n' }]);
		expect(diffBlocks(base('- alpha\n- beta\n'), '- beta\n- alpha\n')).toHaveLength(1);
	});

	it('pairs duplicates in order so they never look moved', () => {
		const b = base('x\n\ny\n\nx\n');
		expect(diffBlocks(b, 'x\n\ny\n\nx\n')).toEqual([]);
	});

	it('a whitespace-only change is an edit, with the exact before and after', () => {
		const b = [{ id: 'k', text: 'text\n' }];
		expect(diffBlocks(b, 'text\n\n')).toEqual([
			{ type: 'edit', id: 'k', before: 'text\n', after: 'text\n\n', layoutOnly: true }
		]);
	});

	it('holds for many shuffles (property)', () => {
		const words = [
			'alpha one',
			'bravo two',
			'charlie three',
			'delta four',
			'echo five',
			'alpha one'
		];
		let seed = 7;
		const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
		for (let n = 0; n < 200; n++) {
			const pick = (len: number) =>
				Array.from(
					{ length: len },
					() => `- ${words[Math.floor(rand() * words.length)]}${rand() < 0.2 ? ' more' : ''}\n`
				);
			const b = base(pick(1 + Math.floor(rand() * 6)).join(''));
			const draft = pick(Math.floor(rand() * 7)).join('');
			expect(applyChanges(b, diffBlocks(b, draft))).toEqual(splitBlocks(draft).map((x) => x.text));
		}
	});

	it('a 300-step renumber is one add and 300 edits, fast', () => {
		const steps = Array.from({ length: 300 }, (_, i) => `Check item number ${i} on the shelf`);
		const doc = (extra: string[]) =>
			[...extra, ...steps].map((t, i) => `${i + 1}. ${t}\n`).join('');
		const b = base(doc([]));
		const started = performance.now();
		const changes = diffBlocks(b, doc(['A new first step']));
		expect(performance.now() - started).toBeLessThan(2000);
		expect(changes.filter((c) => c.type === 'add')).toHaveLength(1);
		expect(changes.filter((c) => c.type === 'edit')).toHaveLength(300);
		expect(changes.filter((c) => c.type === 'move' || c.type === 'remove')).toHaveLength(0);
	});

	it('2,000 blocks all edited stay quick', () => {
		const mk = (salt: string) =>
			Array.from(
				{ length: 2000 },
				(_, i) => `- step ${salt} ${i} lorem ipsum dolor sit amet ${(i * 7919) % 1000}\n`
			).join('');
		const b = base(mk('a'));
		const started = performance.now();
		const changes = diffBlocks(b, mk('b'));
		expect(performance.now() - started).toBeLessThan(5000);
		expect(applyChanges(b, changes)).toEqual(splitBlocks(mk('b')).map((x) => x.text));
	});

	it('marks edits that differ only in trailing whitespace as layoutOnly', () => {
		const b = [{ id: 'k', text: 'text\n' }];
		expect(diffBlocks(b, 'text\n\n')[0]).toMatchObject({ type: 'edit', layoutOnly: true });
		expect(diffBlocks(b, 'texts\n')[0]).not.toHaveProperty('layoutOnly');
	});

	it('applyChanges refuses changes that do not fit', () => {
		const b = base('- a\n- b\n');
		expect(() => applyChanges(b, [{ type: 'remove', id: 'nope', before: '' }])).toThrow();
		expect(() => applyChanges(b, [{ type: 'edit', id: 'nope', before: '', after: '' }])).toThrow();
		expect(() => applyChanges(b, [{ type: 'add', position: 9, text: 'x' }])).toThrow();
		expect(() => applyChanges(b, [{ type: 'add', position: -1, text: 'x' }])).toThrow();
		expect(() =>
			applyChanges(b, [
				{ type: 'add', position: 0, text: 'x' },
				{ type: 'add', position: 0, text: 'y' }
			])
		).toThrow();
		expect(() => applyChanges(b, [{ type: 'move', id: 'b0', from: 0, to: 5 }])).toThrow();
	});
});

describe('closestEach', () => {
	it('gives each text the most alike one at or above the threshold, each taken once, and -1 when none is', () => {
		const among = [
			'2. Count the till twice\n',
			'3. Lock the back door\n',
			'Something else entirely\n'
		];
		const picks = closestEach(
			[
				'1. Count the till twice\n',
				'- Count the till twice\n',
				'4. Lock the back door at six\n',
				'Zebra'
			],
			among
		);
		// Numbers and list marks are not words; the second wanted finds its twin already taken.
		expect(picks).toEqual([0, -1, 1, -1]);
		expect(similarity('4. Lock the back door at six', among[1]!)).toBeGreaterThanOrEqual(0.5);
	});

	it('takes time that grows with the texts, not their product: one long text among many short ones', () => {
		const long = Array.from({ length: 190_000 }, (_, i) =>
			String.fromCharCode(0x4e00 + ((i * 7919) % 20_000))
		).join('');
		const short = Array.from({ length: 2_000 }, (_, i) => `${i + 1}. Step ${i} of the list\n`);
		const started = performance.now();
		expect(closestEach([long], short)).toEqual([-1]);
		expect(performance.now() - started).toBeLessThan(1000);
	});

	it('stops at a fixed amount of work when many texts of one size are alike in length', () => {
		const text = (salt: number, i: number) =>
			Array.from({ length: 1_000 }, (_, k) =>
				String.fromCharCode(0x4e00 + ((k * 7919 + salt * 104_729 + i * 31) % 20_000))
			).join('');
		const wanted = Array.from({ length: 200 }, (_, i) => text(1, i));
		const among = Array.from({ length: 1_800 }, (_, i) => text(2, i));
		const started = performance.now();
		const picks = closestEach(wanted, among);
		expect(performance.now() - started).toBeLessThan(1000);
		expect(picks).toHaveLength(200);
		// Out of work, the rest are not matched rather than matched on half a look.
		expect(closestEach(['Count the till twice'], ['Count the till twice!'], 10)).toEqual([-1]);
		expect(closestEach(['Count the till twice'], ['Count the till twice!'])).toEqual([0]);
	});
});
