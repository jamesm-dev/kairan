import { randomUUID } from 'node:crypto';
import { fromSections, splitBlocks } from '#lib/documents/markdown/index.ts';
import { record } from '#lib/server/db/record.ts';
import { document, section } from '#lib/server/db/schema.ts';
import type { Db } from '#lib/server/db/types.ts';

/**
 * The example SOP that a new copy of Kairan opens with. The ids are fixed, so seeding twice, or
 * from two processes at once, can never make a second copy.
 */
export const DEMO_DOCUMENT_ID = '00000000-0000-4000-8000-000000000001';

const TITLE = 'New hire onboarding';

const SECTIONS: { kind: 'heading' | 'step'; text: string; reason?: string }[] = [
	{ kind: 'heading', text: 'Before the first day' },
	{
		kind: 'step',
		text: 'Send the welcome email with the start time, the address and who to ask for',
		reason: 'Two people arrived at the old office in March.'
	},
	{
		kind: 'step',
		text: 'Set up email, chat and calendar accounts',
		reason: 'Accounts made on the day itself cost the whole first morning.'
	},
	{ kind: 'heading', text: 'First day' },
	{
		kind: 'step',
		text: 'Laptop on day 1',
		reason: 'Nobody should spend the first day reading over a shoulder.'
	},
	{
		kind: 'step',
		text: 'Go through the HR paperwork together, about 30 minutes',
		reason: 'Forms sent by email came back incomplete.'
	},
	{
		kind: 'step',
		text: 'Introduce the team at the morning meeting',
		reason: 'Everyone is already in one place.'
	},
	{ kind: 'heading', text: 'First month' },
	{
		kind: 'step',
		text: 'Check in after 30 days and write down what was confusing',
		reason: 'What the newest person found confusing is what this page gets wrong.'
	}
];

/** Adds the example SOP, with its record, unless it is already there. Returns whether it did. */
export async function seedDemo(db: Db, now: Date): Promise<boolean> {
	if ((await db.$count(document)) > 0) return false;
	// The example as Markdown, cut into blocks: one block for each heading and each step, in this order.
	const blocks = splitBlocks(fromSections(SECTIONS));
	const steps = SECTIONS.map((s, position) => ({
		reason: s.reason,
		position,
		id: randomUUID(),
		kind: blocks[position]!.kind,
		text: blocks[position]!.text
	}));
	const actorLabel = 'Kairan example';
	await record(
		db,
		[
			{
				documentId: DEMO_DOCUMENT_ID,
				type: 'document.created',
				actorLabel,
				at: now,
				after: TITLE
			},
			...steps.map((s, i) => ({
				documentId: DEMO_DOCUMENT_ID,
				sectionId: s.id,
				type: 'section.added',
				actorLabel,
				at: now,
				after: s.text,
				reason: s.reason,
				place: i === 0 ? 'first' : steps[i - 1]!.id
			}))
		],
		async (tx) => {
			await tx.insert(document).values({ id: DEMO_DOCUMENT_ID, title: TITLE, createdAt: now });
			await tx.insert(section).values(
				steps.map(({ id, position, kind, text }) => ({
					id,
					documentId: DEMO_DOCUMENT_ID,
					position,
					kind,
					text
				}))
			);
		}
	);
	return true;
}
