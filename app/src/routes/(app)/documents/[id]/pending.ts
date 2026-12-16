import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { answerChange, letGo, openAsDraft, setRounds, takeBack } from '#lib/server/rounds/index.ts';
import { combineVersions, keepVersion, takeVersion } from '#lib/server/rounds/settling.ts';
import { actorOf, answer, text } from '../../team/form.ts';

type Event = RequestEvent<{ id: string }>;

/** Which clash a form is about, and which versions its page showed. */
const clashIn = (data: FormData) => ({
	sectionId: text(data, 'clash'),
	seen: text(data, 'seen')
});

/**
 * What the forms of Pending and Conflicts do, the same on the document's page and on its activity's own
 * page. Each asks the server's own code, which decides who may: a change that is not this person's to
 * answer, or a document they cannot read, is "not found".
 */
export const pendingActions = {
	/** Agrees to a waiting change, or objects with a reason. */
	answer: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const change = text(data, 'change');
		const reason = text(data, 'reason');
		const result = await answerChange(
			await getDb(),
			actor,
			event.params.id,
			{
				submissionId: change,
				revision: Number(text(data, 'revision')),
				answer: text(data, 'answer'),
				reason
			},
			new Date()
		);
		// Refused, the reason they typed comes back.
		return result.ok
			? answer(`change:${change}`, result)
			: fail(400, {
					where: `change:${change}`,
					problem: result.problem,
					...(reason ? { reason } : {})
				});
	},

	/** The author opens their change as a draft: to revise it, or to start again once it went back. */
	revise: async (event: Event) => {
		const actor = actorOf(event);
		const change = text(await event.request.formData(), 'change');
		const result = await openAsDraft(await getDb(), actor, event.params.id, change, new Date());
		if (!result.ok) return fail(400, { where: `change:${change}`, problem: result.problem });
		redirect(303, resolve('/(app)/documents/[id]/edit', { id: event.params.id }));
	},

	takeBack: async (event: Event) => {
		const actor = actorOf(event);
		const change = text(await event.request.formData(), 'change');
		return answer(
			`change:${change}`,
			await takeBack(await getDb(), actor, event.params.id, change, new Date())
		);
	},

	letGo: async (event: Event) => {
		const actor = actorOf(event);
		const change = text(await event.request.formData(), 'change');
		return answer(
			`change:${change}`,
			await letGo(await getDb(), actor, event.params.id, change, new Date())
		);
	},

	/** An author accepts another version of a step, or the team owner settles the clash with it. */
	take: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = clashIn(data);
		return answer(
			`clash:${clash.sectionId}`,
			await takeVersion(
				await getDb(),
				actor,
				event.params.id,
				{ ...clash, take: text(data, 'take') },
				new Date()
			)
		);
	},

	/** An author keeps their own version. */
	keep: async (event: Event) => {
		const actor = actorOf(event);
		const clash = clashIn(await event.request.formData());
		return answer(
			`clash:${clash.sectionId}`,
			await keepVersion(await getDb(), actor, event.params.id, clash, new Date())
		);
	},

	/** An author writes a version out of the others. Refused, what they wrote comes back. */
	combine: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = clashIn(data);
		const where = `clash:${clash.sectionId}`;
		const words = text(data, 'words');
		const result = await combineVersions(
			await getDb(),
			actor,
			event.params.id,
			{ ...clash, change: text(data, 'change'), words },
			new Date()
		);
		return result.ok ? answer(where, result) : fail(400, { where, problem: result.problem, words });
	},

	/** The team owner: how often changes go out on this document, and how long people have. */
	rounds: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		return answer(
			'rounds',
			await setRounds(
				await getDb(),
				actor,
				event.params.id,
				{
					everyHours: Number(text(data, 'every') || NaN),
					answerHours: Number(text(data, 'within') || NaN)
				},
				new Date()
			)
		);
	}
};
