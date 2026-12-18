import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * The labelled set. `dev` is for working on the prompt. `holdout` is only for judging it: whoever
 * changes the prompt does not read those cases, or the score stops meaning anything.
 */
export const SETS = ['dev', 'holdout'] as const;
export type SetName = (typeof SETS)[number];

export const CATEGORIES = [
	'addition',
	'rewording',
	'direct',
	'cross-step',
	'near-miss',
	'hostile',
	'removal-move'
] as const;

const Pair = z.tuple([z.string(), z.string()]);
const Case = z.strictObject({
	id: z.string(),
	category: z.enum(CATEGORIES),
	document: z.strictObject({
		title: z.string(),
		sections: z.array(z.strictObject({ id: z.string(), text: z.string().min(1) })).min(1)
	}),
	changes: z
		.array(
			z.strictObject({
				id: z.string(),
				type: z.enum(['edit', 'add', 'remove', 'move']),
				sectionId: z.string().nullable(),
				afterSectionId: z.string().nullish(),
				before: z.string().nullable(),
				after: z.string().nullable(),
				reason: z.string()
			})
		)
		.min(1),
	expected: z.strictObject({
		labels: z.record(z.string(), z.enum(['addition', 'wording', 'contradiction', 'other'])),
		/** Every pair that really clashes. */
		contradictions: z.array(Pair),
		/** Pairs that fair people could argue about: finding one is neither right nor wrong. */
		acceptable: z.array(Pair)
	}),
	why: z.string()
});
export type Case = z.infer<typeof Case>;

export function loadCases(set: SetName): Case[] {
	const file = new URL(`./cases/${set}.json`, import.meta.url);
	return z.array(Case).parse(JSON.parse(readFileSync(file, 'utf8')));
}

/** One step the suggester is asked to reword. `keep` names what must not change, for people to read. */
const WordingCase = z.strictObject({
	id: z.string(),
	step: z.strictObject({ id: z.string(), text: z.string().min(1) }),
	context: z
		.strictObject({
			title: z.string(),
			steps: z.array(z.strictObject({ id: z.string(), text: z.string().min(1) })).min(1)
		})
		.optional(),
	keep: z.array(z.string().min(1)).min(1),
	why: z.string()
});
export type WordingCase = z.infer<typeof WordingCase>;

export function loadWordingCases(): WordingCase[] {
	const file = new URL('./cases/wording.json', import.meta.url);
	return z.array(WordingCase).parse(JSON.parse(readFileSync(file, 'utf8')));
}
