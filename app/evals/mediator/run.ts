/**
 * Scores a model on the labelled set. Every run calls the Claude API and costs money.
 *
 *   pnpm eval:mediator --model claude-opus-5-5
 *   pnpm eval:mediator --model claude-haiku-5-5 --set holdout --runs 3
 *   pnpm eval:mediator --model claude-opus-5-5 --limit 3        a cheap first try
 *
 * Needs ANTHROPIC_API_KEY (app/.env is read), or an earlier `ant auth login`. The result is also written to results/.
 * On the holdout set it prints totals and no case, so that nobody tunes the prompt to it.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { claudeMediator, type Effort, SYSTEM_PROMPT } from '#lib/server/mediator/claude.ts';
import { type Case, CATEGORIES, loadCases, type SetName, SETS } from './cases.ts';
import { BAR, compare, meetsBar, type Outcome, PRICES, score } from './score.ts';

const { values } = parseArgs({
	options: {
		model: { type: 'string' },
		set: { type: 'string', default: 'dev' },
		runs: { type: 'string', default: '1' },
		effort: { type: 'string', default: 'medium' },
		limit: { type: 'string' }
	}
});
const model = values.model ?? '';
const set = values.set as SetName;
const effort = values.effort as Effort;
const runs = Number(values.runs);
if (!PRICES[model]) fail(`--model must be one of: ${Object.keys(PRICES).join(', ')}`);
if (!SETS.includes(set)) fail(`--set must be one of: ${SETS.join(', ')}`);
if (!['low', 'medium', 'high'].includes(effort)) fail('--effort must be low, medium or high');
if (!Number.isInteger(runs) || runs < 1 || runs > 5) fail('--runs must be 1 to 5');

const cases = loadCases(set).slice(0, values.limit ? Number(values.limit) : undefined);
const mediator = claudeMediator(new Anthropic({ maxRetries: 4, timeout: 180_000 }), {
	model,
	effort
});
const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

console.log(`${model}, effort ${effort}, ${cases.length} ${set} cases, ${runs} run(s)\n`);
const scores = [];
const all: Outcome[] = [];
for (let run = 1; run <= runs; run += 1) {
	const outcomes = await pool(cases, 6, async (c): Promise<Outcome> => {
		try {
			return { case: c, result: await mediator.check(c) };
		} catch (error) {
			// No key, a wrong one, or no credit fails every case the same way: stop, do not score it.
			const hopeless = [
				Anthropic.CredentialsError,
				Anthropic.AuthenticationError,
				Anthropic.PermissionDeniedError,
				Anthropic.PaymentRequiredError
			].some((kind) => error instanceof kind);
			if (hopeless) fail(`Stopped, nothing was scored. ${(error as Error).message}`);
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
		`Per check: $${total.costPerCheck.toFixed(4)}.`
);

const when = new Date().toISOString();
const result = {
	when,
	model,
	effort,
	set,
	cases: cases.length,
	// Two results can be compared only if they used the same instructions.
	prompt: createHash('sha256').update(SYSTEM_PROMPT).digest('hex').slice(0, 12),
	metBar: worst,
	total,
	runs: scores,
	byCategory
};
if (values.limit) console.log('Not saved: --limit leaves cases out.');
else {
	const name = `${when.slice(0, 16).replace(/[:T]/g, '-')}-${model}-${effort}-${set}.json`;
	writeFileSync(
		new URL(`./results/${name}`, import.meta.url),
		JSON.stringify(result, null, '\t') + '\n'
	);
	console.log(`Saved to evals/mediator/results/${name}`);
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
