/**
 * Scores the checker on the labelled set, built through the app's own `chooseMediator`.
 *
 *   node evals/mediator/run.ts --mediator practice                   free, no network, any time
 *   pnpm eval:mediator --mediator claude --model claude-opus-5-5     PAID: only when the owner says yes
 *   pnpm eval:mediator --mediator claude --set holdout --runs 3      PAID
 *   pnpm eval:mediator --mediator openai --model gpt-6.2-sol         PAID, on OpenAI's key: only when the owner says yes
 *   pnpm eval:mediator --mediator practice --task wording            do suggestions keep the meaning?
 *   pnpm eval:mediator --mediator claude --model claude-opus-5-5 --set holdout --runs 3 --record   PAID: also writes scores.json
 *   pnpm eval:mediator --mediator openai --model gpt-6.2-sol --set holdout --runs 3 --record       PAID: the same, company openai
 *
 * `claude` needs ANTHROPIC_API_KEY (app/.env is read) or an earlier `ant auth login`, and costs money. `openai` needs
 * OPENAI_API_KEY (app/.env is read), stops before any call without it, needs --model (one of OpenAI's priced models,
 * ADR-0043 rule 7), and costs money. `practice` never touches the
 * network and is saved as model kairan-practice at $0. On the holdout set it prints totals and no case.
 * `--task wording` always uses cases/wording.json: the suggester proposes, the checker judges.
 * `--record` adds the scored model to scores.json (the models a team's key may be used for, ADR-0040 rule 9): a clash
 * run of the claude or openai checker over the whole held-back set (--set holdout), at the app's effort, with --runs 3 or more. The change to that file goes in through a reviewed pull request.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { CLAUDE_EFFORT, CLAUDE_MODEL, chooseMediator } from '#lib/server/mediator/choose.ts';
import { claudeMediator, type Effort } from '#lib/server/mediator/claude.ts';
import { claudeSuggester } from '#lib/server/mediator/claude-suggest.ts';
import { openaiMediator } from '#lib/server/mediator/openai.ts';
import { openaiSuggester } from '#lib/server/mediator/openai-suggest.ts';
import type { Mediator } from '#lib/server/mediator/mediator.ts';
import { PRACTICE_MODEL, practiceMediator } from '#lib/server/mediator/practice.ts';
import { practiceSuggester, type Suggester } from '#lib/server/mediator/suggest.ts';
import { hopeless } from './hopeless.ts';
import { appendEntry, entryFrom, offeredAfter, recordProblem } from './record.ts';
import { type Case, CATEGORIES, loadCases, loadWordingCases, type SetName, SETS } from './cases.ts';
import {
	BAR,
	declined,
	compare,
	DECLINE_FLOOR,
	flagProblem,
	meetsBar,
	meetsWordingBar,
	type Outcome,
	parseLimit,
	promptHash,
	score,
	scoreWording,
	suggestAndJudge,
	WORDING_BAR,
	wordingCost,
	wordingPasses
} from './score.ts';

const { values } = parseArgs({
	options: {
		mediator: { type: 'string', default: 'practice' },
		task: { type: 'string', default: 'clash' },
		model: { type: 'string' },
		set: { type: 'string', default: 'dev' },
		runs: { type: 'string', default: '1' },
		effort: { type: 'string' },
		limit: { type: 'string' },
		record: { type: 'boolean', default: false }
	}
});
const kind = values.mediator;
const task = values.task;
const set = values.set as SetName;
const runs = Number(values.runs);
if (kind !== 'claude' && kind !== 'openai' && kind !== 'practice') {
	fail('--mediator must be claude, openai or practice');
}
if (task !== 'clash' && task !== 'wording') fail('--task must be clash or wording');
if (!SETS.includes(set)) fail(`--set must be one of: ${SETS.join(', ')}`);
if (!Number.isInteger(runs) || runs < 1 || runs > 5) fail('--runs must be 1 to 5');
if (values.effort && !['low', 'medium', 'high'].includes(values.effort)) {
	fail('--effort must be low, medium or high');
}

// The same choice the app makes: MEDIATOR=claude with the owner's key, or the free practice checker.
const chosen = chooseMediator({
	setting: kind === 'claude' ? 'claude' : 'practice',
	hosted: false,
	ownerKey: process.env.ANTHROPIC_API_KEY
});
const flags = flagProblem({ mediator: kind, model: values.model, effort: values.effort });
if (flags) fail(flags);
let limit: number | undefined;
try {
	limit = parseLimit(values.limit);
} catch (error) {
	fail((error as Error).message);
}

// OpenAI's key is read from the environment and stops the run before any call when it is missing (ADR-0043 rule 10).
const openaiKey = process.env.OPENAI_API_KEY?.trim();
if (kind === 'openai' && !values.model)
	fail("--mediator openai needs --model, one of OpenAI's priced models.");
if (kind === 'openai' && !openaiKey)
	fail('--mediator openai needs OPENAI_API_KEY (in app/.env). Nothing was called.');

// With no key in the environment the Anthropic SDK finds an earlier `ant auth login` by itself. OpenAI's address is its
// own, written here: neither the environment nor a flag can send the key elsewhere (ADR-0022).
const client =
	kind === 'claude'
		? new Anthropic({
				...(chosen.kind === 'claude' ? { apiKey: chosen.key } : {}),
				maxRetries: 4,
				timeout: 180_000
			})
		: null;
const openaiClient =
	kind === 'openai'
		? new OpenAI({
				apiKey: openaiKey!,
				baseURL: 'https://api.openai.com/v1',
				organization: null,
				project: null,
				maxRetries: 4,
				timeout: 180_000
			})
		: null;
const paid = client !== null || openaiClient !== null;
const model = paid ? (values.model ?? CLAUDE_MODEL) : PRACTICE_MODEL;
const effort = (values.effort ?? (paid ? CLAUDE_EFFORT : 'medium')) as Effort;
const mediator: Mediator = openaiClient
	? openaiMediator(openaiClient, { model, effort })
	: client
		? claudeMediator(client, { model, effort })
		: practiceMediator();
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
const prompt = promptHash(task);

/** No key, a wrong one, or no credit fails every case the same way: stop, do not score it. */
function stopIfHopeless(error: unknown) {
	if (hopeless(error)) fail(`Stopped, nothing was scored. ${(error as Error).message}`);
}

const when = new Date().toISOString();
const stamp = when.slice(0, 16).replace(/[:T]/g, '-');
function save(name: string, result: unknown) {
	if (limit !== undefined) return console.log('Not saved: --limit leaves cases out.');
	writeFileSync(
		new URL(`./results/${name}`, import.meta.url),
		JSON.stringify(result, null, '\t') + '\n'
	);
	console.log(`Saved to evals/mediator/results/${name}`);
}

// Refused before any paid call: a run that could not be recorded is not started for the record.
if (values.record) {
	const problem = recordProblem({
		mediator: kind,
		task,
		limited: limit !== undefined,
		set,
		effort: values.effort ?? CLAUDE_EFFORT,
		runs
	});
	if (problem) fail(`--record: ${problem}`);
}
if (task === 'wording') await runWording();
else await runClash();

async function runWording() {
	const cases = loadWordingCases().slice(0, limit);
	const suggester: Suggester = openaiClient
		? openaiSuggester(openaiClient, { model, effort })
		: client
			? claudeSuggester(client, { model, effort })
			: practiceSuggester();
	console.log(`wording: ${suggester.name} suggests, ${model} judges, ${cases.length} cases\n`);
	const outcomes = await pool(cases, 6, (c) =>
		suggestAndJudge(c, suggester, mediator, stopIfHopeless)
	);
	const s = scoreWording(outcomes);
	for (const o of outcomes.filter((x) => !declined(x) && !wordingPasses(x))) {
		console.log(`${o.id} did not keep the meaning: ${o.error ?? JSON.stringify(o.suggestion)}`);
	}
	const met = meetsWordingBar(s);
	console.log(
		`wording: ${s.passed}/${s.suggested} suggestions keep the meaning (${percent(s.share)}); ` +
			`${s.declined} of ${s.cases} cases got no suggestion (${percent(s.declinedShare)}). ` +
			`Bar: at least ${percent(WORDING_BAR)} keep it and no more than ${percent(DECLINE_FLOOR)} ` +
			`declined: ${met ? 'MET' : 'NOT MET'}.`
	);
	const spent = wordingCost(outcomes, suggester.usage(), model);
	const { judging, suggesting } = spent;
	console.log(
		`Cost $${spent.total.toFixed(3)} (judging $${judging.toFixed(3)}, suggesting $${suggesting.toFixed(3)}).`
	);
	save(`${stamp}-${model}-${effort}-wording.json`, {
		when,
		task: 'wording',
		model,
		suggester: suggester.name,
		effort,
		prompt,
		metBar: met,
		...s,
		judgingCost: judging,
		suggestingCost: suggesting,
		cost: spent.total
	});
}

async function runClash() {
	const cases = loadCases(set).slice(0, limit);
	console.log(`${model}, effort ${effort}, ${cases.length} ${set} cases, ${runs} run(s)\n`);
	const scores = [];
	const all: Outcome[] = [];
	for (let run = 1; run <= runs; run += 1) {
		const outcomes = await pool(cases, 6, async (c): Promise<Outcome> => {
			try {
				return { case: c, result: await mediator.check(c) };
			} catch (error) {
				stopIfHopeless(error);
				return { case: c, result: null, error: String(error) };
			}
		});
		const s = score(outcomes, model);
		scores.push(s);
		all.push(...outcomes);
		console.log(
			`run ${run}: caught ${percent(s.caught)}, flags correct ${percent(s.correct)}, ` +
				`labels right ${percent(s.labelsRight)}, quotes exact ${percent(s.quotesExact)}, ` +
				`${s.failed} failed, ${s.secondsTypical.toFixed(1)} s typical, ` +
				`${s.secondsSlow.toFixed(1)} s slow, $${s.costTotal.toFixed(3)}`
		);
	}

	const total = score(all, model);
	const byCategory = CATEGORIES.map((category) => {
		const part = all.filter((o) => o.case.category === category).map(compare);
		const count = (key: 'caught' | 'missed' | 'falseAlarms') =>
			part.reduce((n, p) => n + p[key].length, 0);
		return {
			category,
			checks: part.length,
			caught: count('caught'),
			missed: count('missed'),
			falseAlarms: count('falseAlarms')
		};
	});
	console.table(byCategory);
	if (set === 'dev') for (const line of mistakes(all)) console.log(line);

	const worst = scores.every(meetsBar);
	console.log(
		`\nBar: caught at least ${percent(BAR.caught)}, flags correct at least ${percent(BAR.correct)}, ` +
			`no failed check, in every run. ${worst ? 'MET' : 'NOT MET'}. ` +
			`Per check: $${total.costPerCheck.toFixed(4)}.` +
			(kind === 'practice' ? ' (The practice checker is not held to the bar.)' : '')
	);
	if (values.record) recordScores(scores, cases.length);
	save(`${stamp}-${model}-${effort}-${set}.json`, {
		when,
		model,
		effort,
		set,
		cases: cases.length,
		prompt,
		metBar: worst,
		total,
		runs: scores,
		byCategory
	});
}

/** Adds this scoring to `scores.json`, the file a team's key reads which models to use from. */
function recordScores(runsScored: ReturnType<typeof score>[], cases: number) {
	const made = entryFrom({
		mediator: kind as 'claude' | 'openai' | 'practice',
		task: task as 'clash' | 'wording',
		limited: limit !== undefined,
		set,
		effort,
		model,
		company: kind === 'openai' ? 'openai' : 'anthropic',
		runs: runsScored,
		cases,
		when: new Date(when)
	});
	if ('refused' in made) return console.log(made.refused);
	const path = new URL('./scores.json', import.meta.url);
	const text = appendEntry(readFileSync(path, 'utf8'), made.entry);
	writeFileSync(path, text);
	const offered = offeredAfter(text).some((m) => m.model === model);
	console.log(
		`Recorded in evals/mediator/scores.json: ${model} ${offered ? 'is offered to teams' : 'did not meet the bar and is not offered'}. Review it in a pull request.`
	);
}

function* mistakes(outcomes: Outcome[]) {
	const textOf = (c: Case, id: string) =>
		c.document.sections.find((s) => s.id === id)?.text ??
		c.changes.find((x) => x.id === id)?.after ??
		'(removed)';
	for (const outcome of outcomes) {
		const { missed, falseAlarms } = compare(outcome);
		const show = (pair: string) =>
			pair
				.split('|')
				.map((id) => `${id} "${textOf(outcome.case, id)}"`)
				.join(' / ');
		if (outcome.error) yield `${outcome.case.id} FAILED: ${outcome.error}`;
		for (const pair of missed) yield `${outcome.case.id} missed: ${show(pair)}`;
		for (const pair of falseAlarms) {
			const why = outcome.result?.contradictions.find((c) =>
				pair.split('|').every((id) => id === c.change || id === c.other)
			)?.why;
			yield `${outcome.case.id} false alarm: ${show(pair)}\n    it said: ${why}`;
		}
	}
}

/** Runs `work` on every item, `size` at a time, and keeps the order. */
async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = [];
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await work(items[i]!);
		}
	};
	await Promise.all(Array.from({ length: size }, worker));
	return results;
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}
