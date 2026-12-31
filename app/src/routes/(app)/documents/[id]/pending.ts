import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getDb } from '#lib/server/db/index.ts';
import { answerChange, letGo, openAsDraft, setRounds, takeBack } from '#lib/server/rounds/index.ts';
import { ownerApprove, ownerReject } from '#lib/server/rounds/owner.ts';
import { overrideChange } from '#lib/server/rounds/override.ts';
import {
	editSuggestion,
	ignoreSuggestion,
	takeSuggestion
} from '#lib/server/findings/suggestions.ts';
import {
	acceptFound,
	askForCombined,
	breakFoundTie,
	keepFound,
	notAClash,
	proposeFound
} from '#lib/server/rounds/found.ts';
import { combineVersions, keepVersion, takeVersion } from '#lib/server/rounds/settling.ts';
import { actorOf, answer, text } from '../../team/form.ts';

type Event = RequestEvent<{ id: string }>;

/**
 * What the page showed, back as it was: a browser without script sends line breaks as CRLF, so a version that
 * ends or holds a line break would otherwise never match what the server shows.
 */
const seenIn = (data: FormData) => text(data, 'seen').replace(/\r\n/g, '\n');

/** Which clash a form is about, and which versions its page showed. */
const clashIn = (data: FormData) => ({
	sectionId: text(data, 'clash'),
	seen: seenIn(data)
});
/** The same for a clash the checker found, which has an id of its own. */
const foundIn = (data: FormData) => ({
	clashId: text(data, 'clash'),
	seen: seenIn(data)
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

	/** The document's owner says yes to a change that waits for them, with a reason if they like. */
	ownerApprove: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const change = text(data, 'change');
		const reason = text(data, 'reason');
		const result = await ownerApprove(
			await getDb(),
			actor,
			event.params.id,
			{ submissionId: change, revision: Number(text(data, 'revision')), reason },
			new Date()
		);
		// Refused, the reason they typed comes back.
		return result.ok
			? answer(`change:${change}`, result)
			: fail(400, {
					where: `change:${change}`,
					problem: result.problem,
					which: 'ownerApprove',
					...(reason ? { reason } : {})
				});
	},

	/** ... or turns it down, which needs a reason: it goes back to its author. */
	ownerReject: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const change = text(data, 'change');
		const reason = text(data, 'reason');
		const result = await ownerReject(
			await getDb(),
			actor,
			event.params.id,
			{ submissionId: change, revision: Number(text(data, 'revision')), reason },
			new Date()
		);
		return result.ok
			? answer(`change:${change}`, result)
			: fail(400, {
					where: `change:${change}`,
					problem: result.problem,
					which: 'ownerReject',
					...(reason ? { reason } : {})
				});
	},

	/**
	 * Makes a change that was sent back by objection official anyway, with a reason everyone sees. Who may is the
	 * server's to say: the document's owner, the team owner, or a holder of the override permission.
	 */
	override: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const change = text(data, 'change');
		const reason = text(data, 'reason');
		const result = await overrideChange(
			await getDb(),
			actor,
			event.params.id,
			{ submissionId: change, reason },
			new Date()
		);
		// Refused, the reason they typed comes back.
		return result.ok
			? answer(`change:${change}`, result)
			: fail(400, {
					where: `change:${change}`,
					problem: result.problem,
					which: 'override',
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
				{ ...clash, take: text(data, 'take'), reason: text(data, 'reason') },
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

	/** A clash the checker found: its author keeps their own words. */
	keepFound: async (event: Event) => {
		const actor = actorOf(event);
		const clash = foundIn(await event.request.formData());
		return answer(
			`clash:${clash.clashId}`,
			await keepFound(await getDb(), actor, event.params.id, clash, new Date())
		);
	},

	/** ... accepts the other side's words. */
	acceptFound: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = foundIn(data);
		const where = `clash:${clash.clashId}`;
		const result = await acceptFound(await getDb(), actor, event.params.id, clash, new Date());
		// An official line's editor gets a private draft to bring their line in line (ADR-0032 rule 5), when they
		// may edit: the server says whether one was opened.
		return result.ok && result.drafted
			? { where, saved: true, draft: true }
			: answer(where, result);
	},

	/** ... or writes another version. Refused, what they wrote comes back. */
	proposeFound: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = foundIn(data);
		const where = `clash:${clash.clashId}`;
		const words = text(data, 'words');
		const result = await proposeFound(
			await getDb(),
			actor,
			event.params.id,
			{ ...clash, words },
			new Date()
		);
		if (!result.ok) return fail(400, { where, problem: result.problem, words });
		// A proposal settles nothing: a line's editor gets a draft, a change's author offers a revised change.
		return data.has('line')
			? { where, saved: true, draft: true }
			: { where, saved: true, proposed: true };
	},

	/** Says the two do not clash. The reason is shown to everyone. Refused, it comes back. */
	notAClash: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = foundIn(data);
		const where = `clash:${clash.clashId}`;
		const reason = text(data, 'reason');
		const result = await notAClash(
			await getDb(),
			actor,
			event.params.id,
			{ ...clash, reason },
			new Date()
		);
		return result.ok
			? answer(where, result)
			: fail(400, { where, problem: result.problem, reason, which: 'notAClash' });
	},

	/** The team owner, or the creator when there is no owner (who says why), settles a clash the checker found. */
	breakTie: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = foundIn(data);
		const where = `clash:${clash.clashId}`;
		const reason = text(data, 'reason');
		const result = await breakFoundTie(
			await getDb(),
			actor,
			event.params.id,
			{ ...clash, take: text(data, 'take'), reason },
			new Date()
		);
		return result.ok
			? answer(where, result)
			: fail(400, { where, problem: result.problem, reason, which: 'breakTie' });
	},

	/** Asks the checker for one version out of the two. It arrives in a moment, under the clash. */
	askCombined: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const clash = text(data, 'clash');
		return answer(
			`clash:${clash}`,
			await askForCombined(
				await getDb(),
				actor,
				event.params.id,
				data.has('found') ? { clashId: clash } : { sectionId: clash },
				new Date()
			)
		);
	},

	/**
	 * Wording the checker suggests. Taking it for a waiting change revises it; taking one for a line or the
	 * wording pass (`draft`) opens the person's own draft, where they read it before sending.
	 */
	takeSuggestion: async (event: Event) => {
		const actor = actorOf(event);
		const data = await event.request.formData();
		const id = text(data, 'suggestion');
		const result = await takeSuggestion(await getDb(), actor, event.params.id, id, new Date());
		if (result.ok && data.has('draft'))
			redirect(303, resolve('/(app)/documents/[id]/edit', { id: event.params.id }));
		return answer(`suggestion:${id}`, result);
	},

	/** ... or opens it as their own draft, to change further. */
	editSuggestion: async (event: Event) => {
		const actor = actorOf(event);
		const id = text(await event.request.formData(), 'suggestion');
		const result = await editSuggestion(await getDb(), actor, event.params.id, id, new Date());
		if (!result.ok) return fail(400, { where: `suggestion:${id}`, problem: result.problem });
		redirect(303, resolve('/(app)/documents/[id]/edit', { id: event.params.id }));
	},

	ignoreSuggestion: async (event: Event) => {
		const actor = actorOf(event);
		const id = text(await event.request.formData(), 'suggestion');
		return answer(
			`suggestion:${id}`,
			await ignoreSuggestion(await getDb(), actor, event.params.id, id, new Date())
		);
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
