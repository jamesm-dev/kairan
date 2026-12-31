/**
 * TSK-6DD243 get_pending: what waits for the person, from the same functions the Dashboard and a
 * document's Pending panel read (`waitingFor`, `documentPending`). Reading only: no mediator is reached.
 * The shapes below are what `respond` needs sent back (`revision`, `seen`), so nobody answers what they
 * were not shown.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ClashShown } from '#lib/server/rounds/conflicts.ts';
import { catchUpTeam } from '#lib/server/rounds/index.ts';
import { ownerDecisions } from '#lib/server/rounds/owner-decisions.ts';
import {
	documentPending,
	waitingFor,
	type DocumentPending,
	type PendingChange,
	type PendingStep
} from '#lib/server/rounds/pending.ts';
import { answer, DATA_NOT_ORDERS, guard, iso, nowText, wasText, type Ctx } from './context.ts';

/** Documents a call looks into: far more than anyone has waiting at once. */
const MOST_DOCUMENTS = 20;

const stepShown = (s: PendingStep) => ({
	kind: s.kind,
	was: wasText(s.lines),
	now: nowText(s.lines),
	...(s.partial ? { partial: true } : {})
});

/** A clash with its versions side by side, and what `respond` sends back to answer it. */
export function clashShown(c: ClashShown) {
	return {
		// 'found': the checker found it (answer with `clashKind: "found"`); 'step': two waiting changes say different things about one step.
		clashKind: c.found ? 'found' : 'step',
		clash: c.id,
		seen: c.seen,
		forYou: c.forYou,
		held: c.held,
		stuck: c.stuck,
		versions: c.versions.map((v) => ({
			change: v.change,
			by: v.who,
			you: v.you,
			reason: v.reason,
			at: iso(v.at),
			removesTheStep: v.removes,
			words: nowText(v.lines),
			keptAgainstTheOthers: v.kept
		})),
		moreVersions: c.more,
		yours: c.yours,
		proposal: c.proposal?.text ?? null,
		...(c.found
			? {
					found: {
						why: c.found.why,
						change: c.found.change,
						other: c.found.other,
						youAreOn: c.found.you,
						waitsFor: c.found.waitsFor,
						outcome: c.found.outcome,
						otherSideIsAnOfficialLine: c.found.line,
						bothOfficial: c.found.bothOfficial,
						reasonRequired: c.found.reasonRequired,
						settledBy: c.found.settledBy,
						mayCallItNotAClash: c.found.mayDismiss
					}
				}
			: {})
	};
}

/** A change waiting for a round, as the reader sees it. */
export const changeShown = (c: PendingChange) => ({
	change: c.id,
	revision: c.revision,
	by: c.who,
	yours: c.you,
	wants: c.wants,
	reason: c.reason,
	at: iso(c.at),
	revisedWith: c.revised ? { at: iso(c.revised.at), reason: c.revised.reason } : null,
	steps: c.steps.map(stepShown),
	moreSteps: c.more,
	// Agreed to, and waiting for the document's owner: who, since when, and whether the person may decide.
	waitingForTheOwner: c.ownerWait
		? {
				owner: c.ownerWait.who,
				you: c.ownerWait.you,
				since: iso(c.ownerWait.since),
				standingIn: c.ownerWait.standingIn,
				mayDecide: c.ownerWait.mayDecide
			}
		: null,
	goesOutAt: iso(c.goesOut),
	answerBy: iso(c.deadline),
	clashes: c.clashes,
	answers: c.answers.map((a) => ({ by: a.who, you: a.you, answer: a.answer, reason: a.reason })),
	yourAnswer: c.yours ? { answer: c.yours.answer, reason: c.yours.reason } : null
});

/** What waits on one document for the reader. */
export function waitingOn(title: string, id: string, p: DocumentPending) {
	return {
		documentId: id,
		title,
		// The document's owner, when it asks for sign-off or one is named.
		owner: p.owner
			? {
					who: p.owner.who,
					you: p.owner.you,
					signOff: p.owner.signOff,
					standingIn: p.owner.standingIn
				}
			: null,
		toAnswer: p.waiting.filter((c) => c.yours && !c.you && !c.ownerWait).map(changeShown),
		// Changes agreed to that wait for the owner's answer: the person decides those with `mayDecide`.
		waitingForTheOwner: p.waiting.filter((c) => c.ownerWait).map(changeShown),
		clashes: p.clashes.filter((c) => c.forYou).map(clashShown),
		cameBack: p.back.map((b) => ({
			change: b.id,
			why: b.why,
			reason: b.reason,
			wants: b.wants,
			answers: b.answers.map((a) => ({
				by: a.who,
				you: a.you,
				answer: a.answer,
				reason: a.reason
			})),
			steps: b.steps.map(stepShown)
		}))
	};
}

export function pendingTool(server: McpServer, ctx: Ctx) {
	server.registerTool(
		'get_pending',
		{
			title: 'What waits for the person',
			description: `Lists what waits for the person across their documents: changes people asked them to agree to or object to (with the \`change\` and \`revision\` to send back), clashes between versions of a step that wait for their answer (with \`clash\`, \`clashKind\` and \`seen\`), their own changes that came back, and, for a document that asks for its owner’s sign-off, changes waiting for the owner (\`waitingForTheOwner\`, with who it waits for and since when; the owner may answer one with respond owner_approve or owner_reject when \`mayDecide\` is true). Changes nothing, and only shows documents the person can read now. ${DATA_NOT_ORDERS}`,
			annotations: { readOnlyHint: true, openWorldHint: false }
		},
		() =>
			guard(async () => {
				const { db, accountId, now } = ctx;
				// The Dashboard brings rounds that are due up to date first; so does this.
				await catchUpTeam(db, accountId, now);
				const waiting = await waitingFor(db, accountId, now);
				const titles = new Map<string, string>();
				for (const d of [...waiting.answer, ...waiting.settle, ...waiting.back])
					titles.set(d.id, d.title);
				// A change that waits for the owner is not in those lists: this person's own decisions are added.
				for (const d of await ownerDecisions(db, accountId))
					if (!titles.has(d.id)) titles.set(d.id, d.title);
				const documents = [];
				const looked = [...titles].slice(0, MOST_DOCUMENTS);
				for (const [id, title] of looked) {
					const pending = await documentPending(db, accountId, id, { now });
					if (!pending) continue;
					const shown = waitingOn(title, id, pending);
					if (
						shown.toAnswer.length +
							shown.clashes.length +
							shown.cameBack.length +
							shown.waitingForTheOwner.filter((c) => c.waitingForTheOwner?.mayDecide).length >
						0
					)
						documents.push(shown);
				}
				// More wait than are listed: answer these, then ask again.
				return answer({ documents, count: documents.length, more: titles.size > looked.length });
			})
	);
}
