import {
	changeText,
	verify,
	type Change,
	type CheckInput,
	type CheckResult,
	type Contradiction,
	type Label,
	type Mediator
} from './mediator.ts';
import { practiceTokens } from '../checks/prices.ts';

/**
 * The free "practice" checker (ADR-0031): rules only, no key, no network. It finds the same subject
 * given a different number, day, time or weekday, "always" against "never", and "must" against
 * "must not". Precision over recall: when unsure it says nothing, so a quiet result proves little.
 * Everything it returns carries the model name below, so pages can mark it as practice.
 */
export const PRACTICE_MODEL = 'kairan-practice';

/**
 * What the practice checker records as the tokens it used (ADR-0040 rule 3): about what a check of the same text
 * would use, so the limits can be tried on a computer. The answer counts a small fixed amount. No money is spent.
 */
export const PRACTICE_TOKENS_OUT = 100;

export const isPractice = (result: { model: string }) => result.model === PRACTICE_MODEL;

type Quantity = { kind: string; key: string; value: number; quote: string };

const HOURS: Record<string, number> = {
	minute: 1 / 60,
	min: 1 / 60,
	hour: 1,
	hr: 1,
	day: 24,
	week: 168,
	month: 720
};
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const UNIT_WORDS = new Set([...Object.keys(HOURS), 'am', 'pm']);
const STOP = new Set(
	`a an the and or of to in on at by for with from within before after until is are be it its this that
	their they them you your we our as if then than so not no must never always should will can may each
	every all any one two three first new more per who whom has have had do does`.split(/\s+/)
);

const g = (m: RegExpExecArray, i: number) => m[i] ?? '';
const num = (s: string) => Number.parseFloat(s);
const singular = (w: string) => (w.length > 3 ? w.replace(/(?:es|s)$/, '') : w);
/** "minutes" is a unit as much as "minute" is: look before stemming turns it into "minut". */
const isUnit = (w: string) => UNIT_WORDS.has(w) || UNIT_WORDS.has(w.replace(/s$/, ''));

/** The numbers, days, times and weekdays a text states, each with the exact words that state it. */
function quantities(text: string): Quantity[] {
	const found: Quantity[] = [];
	const taken: [number, number][] = [];
	const add = (m: RegExpExecArray, kind: string, key: string, value: number) => {
		const span: [number, number] = [m.index, m.index + g(m, 0).length];
		if (taken.some(([a, b]) => span[0] < b && a < span[1])) return;
		taken.push(span);
		found.push({ kind, key, value, quote: g(m, 0) });
	};
	for (const m of text.matchAll(/\bday\s+(\d+)\b/gi)) add(m, 'day', 'day', num(g(m, 1)));
	for (const m of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi)) {
		const h = (num(g(m, 1)) % 12) + (g(m, 3).toLowerCase() === 'pm' ? 12 : 0);
		add(m, 'time', 'time', h * 60 + num(g(m, 2) || '0'));
	}
	for (const m of text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) {
		add(m, 'time', 'time', num(g(m, 1)) * 60 + num(g(m, 2)));
	}
	for (const m of text.matchAll(/\b(\d+(?:\.\d+)?)\s*(minute|min|hour|hr|day|week|month)s?\b/gi)) {
		add(m, 'duration', 'duration', num(g(m, 1)) * (HOURS[g(m, 2).toLowerCase()] ?? 0));
	}
	for (const m of text.matchAll(new RegExp(`\\b(${WEEKDAYS.join('|')})\\b`, 'gi'))) {
		add(m, 'weekday', 'weekday', WEEKDAYS.indexOf(g(m, 1).toLowerCase()));
	}
	for (const m of text.matchAll(/\b(\d+)\s+([a-z]{3,})\b/gi)) {
		const raw = g(m, 2).toLowerCase();
		const noun = singular(raw);
		if (isUnit(raw) || STOP.has(noun)) continue;
		add(m, 'count', noun, num(g(m, 1)));
	}
	return found;
}

/** The words that say what a text is about, with numbers, units and small words left out. */
function subject(text: string): Set<string> {
	const words = text.toLowerCase().match(/[a-z]{3,}/g) ?? [];
	const skip = new Set(WEEKDAYS);
	return new Set(
		words
			.filter((w) => !isUnit(w) && !skip.has(w))
			.map(singular)
			.filter((w) => !STOP.has(w))
	);
}

/** How many subject words the texts share, and how many the shorter one has. */
const shared = (a: string, b: string) => {
	const sa = subject(a);
	const sb = subject(b);
	return { common: [...sa].filter((w) => sb.has(w)).length, least: Math.min(sa.size, sb.size) };
};

type Hit = { changeQuote: string; otherQuote: string; why: string };

/** One clash between two texts, or null. `near` means one text replaces the other. */
function clash(a: string, b: string, near: boolean): Hit | null {
	const { common, least } = shared(a, b);
	// Two texts about the same thing share most of what the shorter one is about.
	if (common < (near ? 1 : 2) || (!near && common < least * 0.7)) return null;

	const qa = quantities(a);
	const qb = quantities(b);
	for (const kind of new Set(qa.map((q) => `${q.kind}:${q.key}`))) {
		const xs = qa.filter((q) => `${q.kind}:${q.key}` === kind);
		const ys = qb.filter((q) => `${q.kind}:${q.key}` === kind);
		// Exactly one on each side, or it is unclear which one is meant.
		const x = xs[0];
		const y = ys[0];
		if (xs.length !== 1 || ys.length !== 1 || !x || !y) continue;
		if (Math.abs(x.value - y.value) < 1e-9) continue;
		return {
			changeQuote: x.quote,
			otherQuote: y.quote,
			why: `One says "${x.quote}" and the other "${y.quote}" for the same thing, so both cannot be followed.`
		};
	}

	const MUST = /\bmust\b(?!\s+(?:not|never)\b)/i;
	const MUST_NOT = /\bmust\s+(?:not|never)\b|\bmustn['\u2019]t\b/i;
	const pairs: [RegExp, RegExp, string][] = [
		[/\balways\b/i, /\bnever\b/i, 'always'],
		[/\bnever\b/i, /\balways\b/i, 'never'],
		[MUST, MUST_NOT, 'must'],
		[MUST_NOT, MUST, 'must not']
	];
	for (const [left, right] of pairs) {
		const x = left.exec(a);
		const y = right.exec(b);
		// A text that holds both words clashes with its own reworded copy: say nothing.
		if (x && y && !right.test(a) && !left.test(b)) {
			return {
				changeQuote: x[0],
				otherQuote: y[0],
				why: `One says "${x[0]}" and the other "${y[0]}", so both cannot be followed.`
			};
		}
	}
	return null;
}

const squash = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9\s]/g, ' ')
		.split(/\s+/)
		.filter(Boolean);

/** Same words in the same order, ignoring case and punctuation. */
const sameWords = (a: string, b: string) => squash(a).join(' ') === squash(b).join(' ');

/** `after` keeps every word of `before`, in order, and adds some. */
function keepsAll(before: string, after: string) {
	const need = squash(before);
	const have = squash(after);
	let i = 0;
	for (const w of have) if (w === need[i]) i += 1;
	return need.length > 0 && i === need.length && have.length > need.length;
}

export function practiceMediator(): Mediator {
	const used = { tokensIn: 0, tokensOut: 0 };
	return {
		usage: () => ({ ...used }),
		check(input: CheckInput): Promise<CheckResult> {
			const started = performance.now();
			const found = findClashes(input);
			const checked = verify(input, { contradictions: found, labels: labelAll(input) });
			const read = [
				...input.document.sections.map((s) => s.text),
				...input.changes.flatMap((c) => [c.before ?? '', c.after ?? '', c.reason])
			].join('\n');
			const tokensIn = practiceTokens(read);
			used.tokensIn += tokensIn;
			used.tokensOut += PRACTICE_TOKENS_OUT;
			return Promise.resolve({
				...checked,
				model: PRACTICE_MODEL,
				tokensIn,
				tokensOut: PRACTICE_TOKENS_OUT,
				ms: performance.now() - started
			});
		}
	};
}

const reads = (c: Change) => c.type === 'edit' || c.type === 'add';

function findClashes({ document, changes }: CheckInput): Contradiction[] {
	const out: Contradiction[] = [];
	const rewritten = new Set(
		changes.filter((c) => c.type !== 'add' && c.sectionId).map((c) => c.sectionId as string)
	);
	const live = changes.filter(reads);

	for (const c of live) {
		const text = changeText(c);
		for (const step of document.sections) {
			const replaced = c.type === 'edit' && c.sectionId === step.id;
			// A step another change rewrites is not what people will read, so it proves nothing.
			if (!replaced && rewritten.has(step.id)) continue;
			const hit = clash(text, step.text, replaced);
			if (hit) out.push({ change: c.id, other: step.id, ...hit });
		}
	}
	for (let i = 0; i < live.length; i += 1) {
		for (let j = i + 1; j < live.length; j += 1) {
			const a = live[i];
			const b = live[j];
			if (!a || !b) continue;
			const hit = clash(changeText(a), changeText(b), false);
			if (hit) out.push({ change: a.id, other: b.id, ...hit });
		}
	}
	return out;
}

function labelAll({ document, changes }: CheckInput) {
	const step = new Map(document.sections.map((s) => [s.id, s.text]));
	const labels: { change: string; label: Label }[] = changes.map((c) => {
		const after = c.after ?? '';
		if (c.type === 'add') {
			const copy = document.sections.some((s) => sameWords(s.text, after));
			return { change: c.id, label: copy ? 'wording' : 'addition' };
		}
		if (c.type === 'edit') {
			const old = (c.sectionId ? step.get(c.sectionId) : undefined) ?? c.before ?? '';
			if (sameWords(old, after)) return { change: c.id, label: 'wording' };
			if (keepsAll(old, after)) return { change: c.id, label: 'addition' };
		}
		return { change: c.id, label: 'other' };
	});
	return labels;
}
