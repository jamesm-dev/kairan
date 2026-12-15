import { getContext, setContext } from 'svelte';
import type { Assignee, Board, EpicColour, Plan, TaskIndex } from './api.ts';

/** What every section reads: the plan, the board, and the ONE task index built from them. */
export interface Ctx {
	plan: Plan;
	board: Board;
	today: string;
	index: TaskIndex;
	/** The phase the project is actually on, with any advance made here applied. */
	current: number;
	pending: boolean;
	colours: Map<string, EpicColour>;
	people: Assignee[];
	/** The open task, from `?task=`. */
	taskId: string | null;
	/** Runs a write, then re-reads both stores. Rejects with the server's own sentence. */
	write: <T>(run: () => Promise<T>) => Promise<T>;
	openTask: (id: string, opener?: HTMLElement | null) => void;
	closeTask: () => void;
	/** The element focus returns to when a drawer closes. */
	opener: () => HTMLElement | null;
}

const KEY = Symbol('management');
export const provide = (ctx: Ctx) => setContext(KEY, ctx);
export const useCtx = () => getContext<Ctx>(KEY);
