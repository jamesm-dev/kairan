<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Logo from '#lib/ui/Logo.svelte';
	import Wordmark from '#lib/ui/Wordmark.svelte';
	import { here, shallow } from './urlstate.ts';
	import { onMount, untrack } from 'svelte';
	import {
		advancePending,
		buildTaskIndex,
		effectivePhase,
		epicColours,
		lastPhase,
		phaseGate,
		phaseProgress,
		sidebarCounts,
		sprintStatus,
		writes,
		type Board,
		type Plan
	} from './api.ts';
	import { provide, type Ctx } from './ctx.ts';
	import Board_ from './sections/Board.svelte';
	import Specs from './sections/Specs.svelte';
	import Status from './sections/Status.svelte';
	import Team from './sections/Team.svelte';
	import TaskDrawer from './ui/TaskDrawer.svelte';
	import { cls } from './ui/styles.ts';

	let {
		data
	}: { data: { plan: Plan | null; board: Board | null; today: string; failed: string | null } } =
		$props();

	const SECTIONS = [
		{ id: 'board', label: 'Board' },
		{ id: 'specs', label: 'Specs' },
		{ id: 'team', label: 'Team' },
		{ id: 'status', label: 'Status' }
	];

	// The fragment is the route. The server cannot see it, so Board renders first and the real
	// section follows once the page is in the browser.
	let section = $state('board');
	function readHash() {
		const wanted = location.hash.slice(1);
		section = SECTIONS.some((s) => s.id === wanted) ? wanted : 'board';
	}
	onMount(readHash);

	const plan = $derived(data.plan);
	const board = $derived(data.board);
	// The one effective-task index, built once per load and passed down.
	const index = $derived(plan && board ? buildTaskIndex(plan, board) : null);
	const current = $derived(plan && board ? effectivePhase(plan, board) : 0);
	const pending = $derived(plan && board ? advancePending(plan, board) : false);
	const counts = $derived(plan && board && index ? sidebarCounts(plan, board, index) : null);
	const phase = $derived(plan?.phases.find((p) => p.n === current));
	const activeSprint = $derived(
		board?.sprints.find((s) => sprintStatus(s, data.today) === 'active') ?? null
	);
	const progress = $derived(index ? phaseProgress(index, current) : 0);
	const taskId = $derived(here().searchParams.get('task'));

	let opener: HTMLElement | null = null;

	async function write<T>(run: () => Promise<T>): Promise<T> {
		const result = await run();
		// Nothing is applied optimistically: both stores are read again, and everything re-derives.
		await refreshAll();
		return result;
	}

	function withTask(id: string | null) {
		const url = here();
		if (id) url.searchParams.set('task', id);
		else url.searchParams.delete('task');
		return url;
	}

	provide({
		get plan() {
			return plan!;
		},
		get board() {
			return board!;
		},
		get today() {
			return data.today;
		},
		get index() {
			return index!;
		},
		get current() {
			return current;
		},
		get pending() {
			return pending;
		},
		get colours() {
			return epicColours(plan!);
		},
		get people() {
			return board?.assignees ?? [];
		},
		get taskId() {
			return taskId;
		},
		write,
		openTask(id, from) {
			opener = from ?? null;
			// A push, so the back button closes the drawer.
			shallow(withTask(id), { state: { task: id } });
		},
		closeTask() {
			if (page.state.task) history.back();
			else shallow(withTask(null), { replace: true, state: {} });
		},
		opener: () => opener
	} satisfies Ctx);

	// --- a finished phase moves on by itself, and says so ---------------------------------------
	interface Announcement {
		from: number;
		to: number;
		clean: boolean;
		left: string;
	}
	let announcement = $state<Announcement | null>(null);
	// Reactive state, not a plain variable: the effect below must re-run when this clears, or a run
	// of finished phases advances once and stops instead of cascading.
	let advancing = $state(false);
	let refused = $state(-1);

	$effect(() => {
		if (!plan || !board || !index || advancing) return;
		if (current >= lastPhase(plan) || refused === current) return;
		const gate = phaseGate(plan, board, index, current);
		if (!gate.tasksSettled) return;
		const from = current;
		untrack(() => {
			advancing = true;
			writes
				.phaseAdvance({
					phase: from,
					eligible: gate.open,
					force: !gate.open,
					leftUnfinished: gate.leftUnfinished
				})
				.then(() => refreshAll())
				.then(() => {
					// One announcement for the whole cascade, from the earliest phase it started at.
					announcement = {
						from: announcement?.from ?? from,
						to: from + 1,
						clean: (announcement?.clean ?? true) && gate.open,
						left: [announcement?.left, gate.leftUnfinished].filter(Boolean).join(', ')
					};
				})
				// A refused advance is not worth interrupting the page for: Status shows what is outstanding.
				.catch(() => (refused = from))
				.finally(() => (advancing = false));
		});
	});
</script>

<div class="grid min-h-screen grid-cols-1 text-[14px] min-[821px]:grid-cols-[248px_minmax(0,1fr)]">
	<aside
		class="flex flex-col gap-4 border-b border-line bg-soft p-4 min-[821px]:sticky min-[821px]:top-0 min-[821px]:h-screen min-[821px]:gap-6 min-[821px]:overflow-y-auto min-[821px]:border-r min-[821px]:border-b-0 min-[821px]:p-6"
	>
		<div class="flex flex-col gap-1">
			{#if plan}
				<!-- The official mark and word logo, as in the site header: a 26px mark and a 17px word
				     logo, 10px apart. It links home, as the site header does. -->
				<a
					class="inline-flex min-h-11 w-fit items-center gap-2.5 text-[1.0625rem] sm:min-h-9"
					href={resolve('/')}
				>
					<span class="size-6.5 flex-none"><Logo /></span>
					<Wordmark />
				</a>
			{:else}
				<p class="font-display text-[1.05rem] font-bold">
					{data.failed ? 'Management' : 'Loading…'}
				</p>
			{/if}
			{#if plan}
				<p class="text-mute">
					Phase {current} of {plan.phases.length} — {phase?.name ?? ''}
				</p>
				{#if pending}
					<p
						class="text-[0.72rem] tracking-[0.06em] text-warn uppercase"
						title="Advanced here; the roadmap catches up on the next /setup"
					>
						roadmap pending
					</p>
				{/if}
				<!-- Absent entirely until a sprint exists: never the words "No sprint defined". -->
				{#if board && board.sprints.length > 0}
					<p class="text-mute">{activeSprint ? activeSprint.name : 'no active sprint'}</p>
				{/if}
			{/if}
		</div>

		<nav aria-label="Dashboard sections" class="flex flex-wrap gap-1 min-[821px]:flex-col">
			{#each SECTIONS as item (item.id)}
				<a
					href="#{item.id}"
					data-sveltekit-reset="false"
					aria-current={section === item.id ? 'page' : undefined}
					onclick={() => (section = item.id)}
					class="relative flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 hover:bg-paper sm:min-h-9 {section ===
					item.id
						? 'bg-paper font-semibold shadow-[inset_2px_0_0_var(--color-accent)]'
						: ''}"
				>
					<span>{item.label}</span>
					{#if counts && counts[item.id as keyof typeof counts] !== null}
						<span class="text-[0.8rem] font-normal text-mute tabular-nums">
							{counts[item.id as keyof typeof counts]}
						</span>
					{/if}
				</a>
			{/each}
		</nav>

		{#if plan}
			<div class="flex flex-col gap-2 min-[821px]:mt-auto">
				<progress class="phase-bar" max="100" value={progress} aria-label="Phase {current} progress"
				></progress>
				<p class="text-[0.8rem] text-mute tabular-nums">
					{progress}% of Phase {current} tasks done
				</p>
			</div>
		{/if}
	</aside>

	<div class="flex min-w-0 flex-col gap-8 px-4 pt-5 pb-12 min-[821px]:px-8 min-[821px]:pt-8">
		{#if announcement}
			<div
				class="{cls.note} {announcement.clean
					? 'border-green'
					: 'border-warn'} flex flex-wrap items-center gap-3"
				role="status"
			>
				<p class="min-w-0 flex-1">
					{#if announcement.to - announcement.from > 1}
						Phases {announcement.from}–{announcement.to - 1} had no work left
					{:else}
						Phase {announcement.from} had no work left
					{/if}
					— now on Phase {announcement.to}. Every task was done or parked, so the project moved on
					by itself.
					{#if announcement.left}
						It moved past {announcement.left}, which is recorded rather than marked met.
					{/if}
					<code>.idea/ROADMAP.md</code> catches up on the next <code>/setup</code>.
				</p>
				<button type="button" class={cls.action} onclick={() => (announcement = null)}>
					Dismiss
				</button>
			</div>
		{/if}

		{#if data.failed}
			<p role="alert" class="text-red">Could not load the dashboard: {data.failed}</p>
		{:else if !plan || !board || !index}
			<p class="text-mute">Loading…</p>
		{:else if section === 'specs'}
			<Specs />
		{:else if section === 'team'}
			<Team />
		{:else if section === 'status'}
			<Status />
		{:else}
			<Board_ />
		{/if}
	</div>
</div>

{#if index && taskId}
	{@const task =
		index.get(taskId) ??
		[...index.values()].find((t) => t.id.toLowerCase() === taskId.toLowerCase())}
	{#if task}<TaskDrawer {task} />{/if}
{/if}

<svelte:window onhashchange={readHash} />
