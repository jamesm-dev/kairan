/**
 * `run.ts --record`: what a scoring run writes to `scores.json` (ADR-0040 rule 9). Pure, so it is tested with a
 * stub mediator and no network: the run hands over what it measured and gets back the new file text, or a
 * refusal in words. Only a real scoring run is recorded: never the free practice checker, a run that left cases
 * out, or the wording task.
 */
import {
	currentPrompt,
	FEWEST_RUNS,
	offeredFrom,
	parseEntry,
	parseScores,
	SCORED_EFFORT,
	type ScoredModel
} from '#lib/server/mediator/scores.ts';
import type { Score } from './score.ts';

export type RecordInput = {
	mediator: 'claude' | 'openai' | 'practice';
	task: 'clash' | 'wording';
	/** `--limit` was given: the set was cut short. */
	limited: boolean;
	/** The labelled set it was scored on, and the effort it ran at. */
	set: string;
	effort: string;
	model: string;
	/** The company of the model: Anthropic's or OpenAI's, the two the app has an adapter for. */
	company: string;
	/** Each run's score, from `score()`. */
	runs: Score[];
	cases: number;
	/** The moment of the run. */
	when: Date;
};

/**
 * Why a run cannot be recorded, or null. Asked before any paid call and again when the entry is made: only a real
 * clash run of the claude or openai checker, over the whole held-back set, at the effort the app uses, at least three runs.
 */
export function recordProblem(i: {
	mediator: string;
	task: string;
	limited: boolean;
	set: string;
	effort: string;
	runs: number;
}): string | null {
	if (i.mediator !== 'claude' && i.mediator !== 'openai')
		return 'the practice checker is not a model a team key can run.';
	if (i.task !== 'clash') return 'only the clash test is recorded.';
	if (i.limited) return '--limit leaves cases out of the set.';
	if (i.set !== 'holdout') return 'only a score on the held-back set (--set holdout) counts.';
	if (i.effort !== SCORED_EFFORT)
		return `a team key runs at effort ${SCORED_EFFORT}, so only a score at that effort counts.`;
	if (i.runs < FEWEST_RUNS)
		return `a score rests on at least ${FEWEST_RUNS} runs (--runs ${FEWEST_RUNS}).`;
	return null;
}

/** The one entry a scoring run makes, or why it cannot be recorded. The worst of the runs is what counts. */
export function entryFrom(i: RecordInput): { entry: ScoredModel } | { refused: string } {
	const problem = recordProblem({ ...i, runs: i.runs.length });
	if (problem) return { refused: `Not recorded: ${problem}` };
	if (i.runs.length === 0) return { refused: 'Not recorded: nothing was scored.' };
	const entry = parseEntry({
		company: i.company,
		model: i.model,
		caught: Math.min(...i.runs.map((r) => r.caught)),
		correct: Math.min(...i.runs.map((r) => r.correct)),
		failed: Math.max(...i.runs.map((r) => r.failed)),
		cases: i.cases,
		date: i.when.toISOString().slice(0, 10),
		set: i.set,
		effort: i.effort,
		runs: i.runs.length,
		prompt: currentPrompt()
	});
	return entry ? { entry } : { refused: 'Not recorded: the scores did not make a valid entry.' };
}

/**
 * The file text with the entry added, or in place of an earlier entry of the same company and model (the newest
 * scoring is what counts, so an old pass cannot outlive a failing rerun). Entries that were already malformed are
 * kept as they were.
 */
export function appendEntry(fileText: string, entry: ScoredModel): string {
	const file = JSON.parse(fileText) as { models?: unknown[] };
	const models = Array.isArray(file.models) ? [...file.models] : [];
	const at = models.findIndex((m) => {
		const e = parseEntry(m);
		return e !== null && e.company === entry.company && e.model === entry.model;
	});
	if (at >= 0) models[at] = entry;
	else models.push(entry);
	return JSON.stringify({ ...file, models }, null, '\t') + '\n';
}

/** What the file offers after the change, for the run to print. */
export const offeredAfter = (fileText: string): ScoredModel[] => offeredFrom(JSON.parse(fileText));
export const scoredAfter = (fileText: string): ScoredModel[] => parseScores(JSON.parse(fileText));
