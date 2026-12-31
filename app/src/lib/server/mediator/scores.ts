/**
 * Which models a team's own key may be used for (ADR-0040 rule 9, amending ADR-0031 rule 1). The scoring run
 * (`evals/mediator/run.ts --record`) writes `evals/mediator/scores.json`; a model is offered only when its entry
 * is well formed, its company has an adapter in the app, and its scores met the bar. An entry that is malformed
 * is never offered. Pure: the file is read once at load, and nothing here touches the database.
 */
import { createHash } from 'node:crypto';
import { providerOf, type ProviderId } from '#lib/ai-providers.ts';
import { SYSTEM_PROMPT } from './prompt.ts';
import { BAR } from '../../../../evals/mediator/bar.ts';
import scoresFile from '../../../../evals/mediator/scores.json' with { type: 'json' };

/** Companies whose models the app can call: Anthropic's (mediator/claude.ts) and OpenAI's (mediator/openai.ts, ADR-0043). */
export const ADAPTERS: readonly ProviderId[] = ['anthropic', 'openai'];

export type ScoredModel = {
	company: ProviderId;
	model: string;
	/** Share of the real clashes the model found, 0 to 1. */
	caught: number;
	/** Share of what it flagged that really clashed, 0 to 1. */
	correct: number;
	/** How many failed checks the scoring run had; the bar allows none. */
	failed: number;
	/** The size of the labelled set it was scored on. */
	cases: number;
	/** The day of the scoring run, YYYY-MM-DD. */
	date: string;
	/** Which labelled set it was scored on: only the held-back one counts. */
	set: 'dev' | 'holdout';
	/** The effort the model ran at. */
	effort: 'low' | 'medium' | 'high';
	/** How many runs were made; caught and correct are the worst of them. */
	runs: number;
	/** A short hash of the clash instructions it was scored with (`promptHash('clash')` in the evals). */
	prompt: string;
};

/** The effort the app runs a team key at (CLAUDE_EFFORT in choose.ts, which a test pins to this). */
export const SCORED_EFFORT = 'medium';
/** The fewest runs a score may rest on (TSK-8D87FC's repeat rule). */
export const FEWEST_RUNS = 3;

/** A short hash of the clash instructions now in the app: a score made with other instructions is void. */
export const currentPrompt = () =>
	createHash('sha256').update(SYSTEM_PROMPT).digest('hex').slice(0, 12);

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const FIELDS = 'cases,caught,company,correct,date,effort,failed,model,prompt,runs,set';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const share = (v: unknown): v is number =>
	typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const count = (v: unknown): v is number =>
	typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** One entry as it must be, or null: nothing is guessed at, and an extra field makes it malformed. */
export function parseEntry(raw: unknown): ScoredModel | null {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
	const e = raw as Record<string, unknown>;
	const keys = Object.keys(e).sort().join(',');
	if (keys !== FIELDS) return null;
	const company = providerOf(e.company)?.id;
	if (!company) return null;
	if (typeof e.model !== 'string' || !MODEL.test(e.model)) return null;
	if (!share(e.caught) || !share(e.correct)) return null;
	if (!count(e.failed) || !count(e.cases) || e.cases < 1) return null;
	if (typeof e.date !== 'string' || !DAY.test(e.date)) return null;
	const day = new Date(`${e.date}T00:00:00Z`);
	if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== e.date) return null;
	if (e.set !== 'dev' && e.set !== 'holdout') return null;
	if (e.effort !== 'low' && e.effort !== 'medium' && e.effort !== 'high') return null;
	if (!count(e.runs) || e.runs < 1 || e.runs > 5) return null;
	if (typeof e.prompt !== 'string' || !/^[0-9a-f]{12}$/.test(e.prompt)) return null;
	return {
		company,
		model: e.model,
		caught: e.caught,
		correct: e.correct,
		failed: e.failed,
		cases: e.cases,
		date: e.date,
		set: e.set,
		effort: e.effort,
		runs: e.runs,
		prompt: e.prompt
	};
}

/** Every well formed entry, in file order. Anything else in the file is ignored. */
export function parseScores(file: unknown): ScoredModel[] {
	const models = (file as { models?: unknown } | null)?.models;
	if (!Array.isArray(models)) return [];
	return models.flatMap((m) => parseEntry(m) ?? []);
}

/**
 * Whether a model's scores met the bar of `evals/mediator/score.ts`, and the app can call its company: on the
 * held-back set, at the effort the app uses, over enough runs, with the instructions the app has now.
 */
export const meetsOffer = (m: ScoredModel) =>
	ADAPTERS.includes(m.company) &&
	m.set === 'holdout' &&
	m.effort === SCORED_EFFORT &&
	m.runs >= FEWEST_RUNS &&
	m.prompt === currentPrompt() &&
	m.failed === 0 &&
	m.caught >= BAR.caught &&
	m.correct >= BAR.correct;

/** The models a team's key may be used for, in file order. */
export function offeredFrom(file: unknown): ScoredModel[] {
	return parseScores(file).filter(meetsOffer);
}

/** The checked-in file itself, for a view that is tried with another. */
export const checkedInScores: unknown = scoresFile;

/** The models offered by the checked-in file. */
export const offeredModels = (): ScoredModel[] => offeredFrom(scoresFile);

/** The model a team's key from `company` is used for: the first offered in file order, or null. */
export function modelFor(company: string, offered: ScoredModel[] = offeredModels()): string | null {
	return offered.find((m) => m.company === company)?.model ?? null;
}
