import { describe, expect, it } from 'vitest';
import {
	continueList,
	endStars,
	format,
	indentItems,
	linkOnPaste,
	linkQuery,
	pickLink,
	suggest,
	type Action,
	type Edit
} from './format.ts';

/** Applies an edit; `|` marks the caret, `[` and `]` a selection, in both the input and the answer. */
function run(marked: string, action: Action): string {
	const { text, start, end } = parse(marked);
	return show(apply(text, format(text, start, end, action)));
}

function parse(marked: string) {
	if (marked.includes('|')) {
		const at = marked.indexOf('|');
		return { text: marked.replace('|', ''), start: at, end: at };
	}
	const start = marked.indexOf('[');
	const end = marked.indexOf(']') - 1;
	return { text: marked.replace('[', '').replace(']', ''), start, end };
}

function apply(text: string, edit: Edit) {
	return {
		text: text.slice(0, edit.from) + edit.insert + text.slice(edit.to),
		select: edit.select
	};
}

function show({ text, select: [a, b] }: { text: string; select: [number, number] }) {
	return a === b
		? text.slice(0, a) + '|' + text.slice(a)
		: `${text.slice(0, a)}[${text.slice(a, b)}]${text.slice(b)}`;
}

describe('format: the toolbar and shortcuts (tsk-8eba87)', () => {
	it.each([
		// Bold and italic wrap the selection, and take it off again.
		['say [hello] now', 'bold', 'say **[hello]** now'],
		['say **[hello]** now', 'bold', 'say [hello] now'],
		['say [**hello**] now', 'bold', 'say [hello] now'],
		['say |', 'bold', 'say **[bold text]**'],
		['say [hello] now', 'italic', 'say *[hello]* now'],
		['say *[hello]* now', 'italic', 'say [hello] now'],
		// Italic never takes half of a bold: it adds its own.
		['say **[hello]** now', 'italic', 'say ***[hello]*** now'],
		['say ***[hello]*** now', 'italic', 'say **[hello]** now'],
		['say ***[hello]*** now', 'bold', 'say *[hello]* now'],
		// Links: the address is selected to type over; with nothing chosen, the words are.
		['see [the list]', 'link', 'see [the list]([https://])'],
		['see |', 'link', 'see [[link text]](https://)'],
		// A link to a document: the caret goes between the brackets, where suggestions open.
		['see |', 'document', 'see [[|]]'],
		['see [Price list]', 'document', 'see [[Price list|]]']
	] as const)('%s, %s → %s', (input, action, expected) => {
		expect(run(input, action)).toBe(expected);
	});

	it.each([
		// Headings: the whole line, kept caret; again takes it off.
		['Asking |for time', 'heading', '## Asking |for time'],
		['## Asking |for time', 'heading', 'Asking |for time'],
		['1. Asking |for time', 'heading', '## Asking |for time'],
		// Lists number every line the selection touches, and leave blank lines alone.
		['[one\ntwo\n\nthree]', 'numbers', '[1. one\n2. two\n\n3. three]'],
		['[1. one\n2. two]', 'numbers', '[one\ntwo]'],
		['[one\ntwo]', 'bullets', '[- one\n- two]'],
		['[- one\n- two]', 'bullets', '[one\ntwo]'],
		// Bullets become numbers and back, keeping their indent.
		['[- one\n  - two]', 'numbers', '[1. one\n  2. two]'],
		['|', 'bullets', '- |'],
		// A selection that ends at the start of a line does not take that line.
		['[one\n]two', 'bullets', '[- one]\ntwo']
	] as const)('%j, %s → %j', (input, action, expected) => {
		expect(run(input, action)).toBe(expected);
	});
});

describe('[[ suggestions (tsk-c70d31)', () => {
	it('finds the [[ being typed, and nothing else', () => {
		expect(linkQuery('see [[Pri', 9)).toEqual({ start: 6, query: 'Pri' });
		expect(linkQuery('see [[', 6)).toEqual({ start: 6, query: '' });
		expect(linkQuery('see [[Price list]] and', 22)).toBeNull();
		expect(linkQuery('see [[Price|al', 14)).toBeNull();
		expect(linkQuery('see [[\nPri', 10)).toBeNull();
		expect(linkQuery('see [Pri', 8)).toBeNull();
	});

	it('picking a title closes the link once', () => {
		const typed = 'see [[Pri';
		const edit = pickLink(typed, 6, 9, 'Price list');
		expect(show(apply(typed, edit))).toBe('see [[Price list]]|');
		const paired = 'see [[Pri]] now';
		expect(show(apply(paired, pickLink(paired, 6, 9, 'Price list')))).toBe(
			'see [[Price list]]| now'
		);
	});

	it('suggests titles starting with the words first, then containing them, A to Z', () => {
		const docs = ['Price list', 'Discount approvals', 'Old price rules', 'Holiday requests'].map(
			(title) => ({ title })
		);
		expect(suggest(docs, 'pri').map((d) => d.title)).toEqual(['Price list', 'Old price rules']);
		expect(suggest(docs, '').map((d) => d.title)).toEqual([
			'Discount approvals',
			'Holiday requests',
			'Old price rules',
			'Price list'
		]);
		expect(suggest(docs, 'zzz')).toEqual([]);
		expect(suggest(docs, '', 2)).toHaveLength(2);
	});
});

/** Runs an edit maker on marked text; null stays null. */
function edit(
	marked: string,
	make: (text: string, a: number, b: number) => Edit | null
): string | null {
	const { text, start, end } = parse(marked);
	const e = make(text, start, end);
	return e && show(apply(text, e));
}

describe('lists that keep going', () => {
	it.each([
		['1. one|', '1. one\n2. |'],
		['- one|', '- one\n- |'],
		['* one|', '* one\n* |'],
		['3) one|', '3) one\n4) |'],
		['- [x] done|', '- [x] done\n- [ ] |'],
		['  - nested|', '  - nested\n  - |'],
		['> quoted|', '> quoted\n> |'],
		['> [!note] Title|', '> [!note] Title\n> |'],
		// In the middle of an item, Enter splits it.
		['1. hel|lo', '1. hel\n2. |lo'],
		// The numbered items after it move up by one; deeper lines ride along; a blank line stops it.
		['1. a|\n2. b\n   - x\n3. c\n\n1. other', '1. a\n2. |\n3. b\n   - x\n4. c\n\n1. other'],
		// Enter on an empty item ends the list.
		['1. one\n2. |', '1. one\n|'],
		['- |', '|'],
		['> |', '|']
	])('%j → %j', (input, expected) => {
		expect(edit(input, (t, a) => continueList(t, a))).toBe(expected);
	});

	it('leaves ordinary lines, code and the marker itself alone', () => {
		expect(edit('Just words|', (t, a) => continueList(t, a))).toBeNull();
		expect(edit('```\n- in code|', (t, a) => continueList(t, a))).toBeNull();
		expect(edit('-| one', (t, a) => continueList(t, a))).toBeNull();
	});

	it.each([
		// In: under the item above, numbered from 1 (shown as a, b, c in Kairan's style).
		['1. one\n2. two|', false, '1. one\n   1. two|'],
		['- one\n- two|', false, '- one\n  - two|'],
		['1. one\n   1. sub\n2. two|', false, '1. one\n   1. sub\n   2. two|'],
		// Out: back to the level above, after its last item.
		['1. one\n   1. sub|', true, '1. one\n2. sub|'],
		['- one\n  - sub|', true, '- one\n- sub|']
	] as const)('%j, out %s → %j', (input, out, expected) => {
		expect(edit(input, (t, a, b) => indentItems(t, a, b, out))).toBe(expected);
	});

	it('Tab outside a list, or with nothing above to go under, is left to the browser', () => {
		expect(edit('Words|', (t, a, b) => indentItems(t, a, b, false))).toBeNull();
		expect(edit('1. first|', (t, a, b) => indentItems(t, a, b, false))).toBeNull();
		expect(edit('- top|', (t, a, b) => indentItems(t, a, b, true))).toBeNull();
	});

	it('pasting a web address over words makes a link', () => {
		expect(edit('see [the list]', (t, a, b) => linkOnPaste(t, a, b, 'https://example.com/x'))).toBe(
			'see [the list](https://example.com/x)|'
		);
		expect(edit('see |', (t, a, b) => linkOnPaste(t, a, b, 'https://example.com'))).toBeNull();
		expect(edit('see [it]', (t, a, b) => linkOnPaste(t, a, b, 'javascript:alert(1)'))).toBeNull();
		expect(edit('see [it]', (t, a, b) => linkOnPaste(t, a, b, 'just words'))).toBeNull();
	});
});

describe('endStars', () => {
	it('counts the stars that end a text, the same as the old pattern', () => {
		for (const t of ['', 'x', '*', '**x**', '***', 'a*b', '*a**', 'a **', '** *', 'x\n**']) {
			expect(endStars(t), JSON.stringify(t)).toBe(/\**$/.exec(t)![0].length);
		}
	});

	it('is fast on a very long run of stars, and a bold toggle still works around it', () => {
		const t = '*'.repeat(100_000);
		const start = performance.now();
		expect(endStars(t)).toBe(100_000);
		expect(endStars(`a${t}b`)).toBe(0);
		expect(format(`**x**`, 0, 5, 'bold').insert).toBe('x');
		expect(format(t, 0, 100_000, 'bold')).toBeTruthy();
		expect(performance.now() - start).toBeLessThan(500);
	});
});
