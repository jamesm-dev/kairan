<script lang="ts">
	import {
		activeFilters,
		boardColumns,
		filterTasks,
		plural,
		STATUSES,
		STATUS_LABEL,
		taskList,
		writes,
		type Status,
		type TaskState
	} from '../api.ts';
	import { useCtx } from '../ctx.ts';
	import CreateTaskDrawer from '../ui/CreateTaskDrawer.svelte';
	import { cls } from '../ui/styles.ts';
	import TaskCard from '../ui/TaskCard.svelte';
	import { here, setParams } from '../urlstate.ts';
	import { onMount } from 'svelte';

	const ctx = useCtx();

	// Filters live in the query string, so a narrowed board can be pasted to a colleague.
	const params = $derived(here().searchParams);
	const filters = $derived({
		q: params.get('q') ?? '',
		epic: params.get('epic') ?? '',
		assignee: params.get('assignee') ?? '',
		sprint: params.get('sprint') ?? '',
		origin: params.get('origin') ?? ''
	});
	const all = $derived(taskList(ctx.index));
	const shown = $derived(filterTasks(all, filters, ctx.people));
	const columns = $derived(boardColumns(shown));
	const narrowing = $derived(activeFilters(filters));

	let creating = $state(false);
	let announcement = $state('');
	let problem = $state('');
	let dragging = $state<TaskState | null>(null);
	let over = $state<Status | null>(null);

	async function move(task: TaskState, status: Status) {
		if (task.status === status) return;
		problem = '';
		try {
			await ctx.write(() =>
				task.authored
					? writes.authoredStatus({ taskId: task.id, status })
					: // Back to the derived column clears the override rather than writing the opposite.
						writes.status({ taskId: task.id, status: status === task.planStatus ? null : status })
			);
			announcement = `${task.text} moved to ${STATUS_LABEL[status]}`;
		} catch (error) {
			problem = error instanceof Error ? error.message : 'That did not save.';
		}
	}

	async function assign(task: TaskState) {
		problem = '';
		const first = ctx.people[0];
		if (!first) {
			problem = 'No people yet — add someone on the Team page first.';
			return;
		}
		try {
			await ctx.write(() => writes.assign({ taskId: task.id, assigneeId: first.id }));
		} catch (error) {
			problem = error instanceof Error ? error.message : 'That did not save.';
		}
	}

	function drop(status: Status) {
		const task = dragging;
		dragging = null;
		over = null;
		if (task) void move(task, status);
	}

	// Up to 900px one column fills the screen and the rest are a swipe away. The strip above names
	// every column with its count, and the board opens on the first column that holds work, so a
	// phone never lands on three empty columns with the real work out of sight.
	let strip = $state<HTMLElement>();
	let showing = $state<Status>('parked');
	const column = (status: Status) => strip?.querySelector<HTMLElement>(`[data-col="${status}"]`);

	function track() {
		if (!strip) return;
		const left = strip.scrollLeft;
		let nearest: Status = 'parked';
		let distance = Infinity;
		for (const status of STATUSES) {
			const d = Math.abs((column(status)?.offsetLeft ?? Infinity) - left);
			if (d < distance) [nearest, distance] = [status, d];
		}
		showing = nearest;
	}

	function jump(status: Status) {
		const target = column(status);
		if (!strip || !target) return;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		strip.scrollTo({ left: target.offsetLeft, behavior: still ? 'auto' : 'smooth' });
		showing = status;
	}

	onMount(() => {
		if (!strip || !matchMedia('(max-width: 900px)').matches) return;
		const first = STATUSES.find((status) => columns[status].length > 0);
		const target = first && column(first);
		if (target) {
			strip.scrollLeft = target.offsetLeft;
			showing = first;
		}
	});
</script>

<section class="flex flex-col gap-4">
	<div class="flex flex-col gap-3">
		<h2 class={cls.h2}>Board</h2>
		<p class={cls.lede}>
			{all.length} tasks across {ctx.plan.epics.length} epics. Drag a card to move it — that records what
			you say is happening in board.db and never edits the plan.
		</p>
		<p class={cls.note}>
			A commit is evidence that work happened; only a verified exit criterion makes a derived task
			done. A card dropped into Done without one shows done · unverified and is not counted in
			readiness.
		</p>
	</div>

	<p class="visually-hidden" role="status" aria-live="polite">{announcement}</p>
	{#if problem}<p role="alert" class="text-red">{problem}</p>{/if}

	<!-- On a phone: search on its own line, the filters two to a row, Create task full width below. -->
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div
			class="flex min-w-0 basis-full flex-wrap items-end gap-3 sm:flex-1 sm:basis-auto [&_select]:w-full [&>label:not(:first-child)]:min-w-36 [&>label:not(:first-child)]:flex-1 sm:[&>label:not(:first-child)]:flex-none"
		>
			<label class="min-w-[12rem] basis-full sm:max-w-[20rem] sm:flex-1 sm:basis-auto">
				<span class="visually-hidden">Search tasks</span>
				<input
					type="search"
					class="{cls.toolbarField} w-full"
					placeholder="Search title, epic, assignee, TSK-…"
					value={filters.q}
					oninput={(e) => setParams({ q: e.currentTarget.value })}
				/>
			</label>
			<label class={cls.label}>
				Epic
				<select
					class={cls.toolbarField}
					value={filters.epic}
					onchange={(e) => setParams({ epic: e.currentTarget.value })}
				>
					<option value="">All</option>
					{#each ctx.plan.epics as epic (epic.title)}<option value={epic.title}>
							{epic.title}
						</option>{/each}
				</select>
			</label>
			<label class={cls.label}>
				Assignee
				<select
					class={cls.toolbarField}
					value={filters.assignee}
					onchange={(e) => setParams({ assignee: e.currentTarget.value })}
				>
					<option value="">Everyone</option>
					<option value="none">Unassigned</option>
					{#each ctx.people as person (person.id)}<option value={String(person.id)}>
							{person.name}
						</option>{/each}
				</select>
			</label>
			<!-- A control for something that does not exist yet is absent, not empty. -->
			{#if ctx.board.sprints.length > 0}
				<label class={cls.label}>
					Sprint
					<select
						class={cls.toolbarField}
						value={filters.sprint}
						onchange={(e) => setParams({ sprint: e.currentTarget.value })}
					>
						<option value="">All</option>
						<option value="none">No sprint</option>
						{#each ctx.board.sprints as sprint (sprint.id)}<option value={String(sprint.id)}>
								{sprint.name}
							</option>{/each}
					</select>
				</label>
			{/if}
			<label class={cls.label}>
				Origin
				<select
					class={cls.toolbarField}
					value={filters.origin}
					onchange={(e) => setParams({ origin: e.currentTarget.value })}
				>
					<option value="">All</option>
					<option value="derived">From the plan</option>
					<option value="authored">Ad-hoc</option>
				</select>
			</label>
			{#if narrowing > 0}
				<button
					type="button"
					class={cls.clear}
					onclick={() => setParams({ q: '', epic: '', assignee: '', sprint: '', origin: '' })}
				>
					Clear {plural(narrowing, 'filter', 'filters')} · showing {shown.length} of {all.length}
				</button>
			{/if}
		</div>
		<button type="button" class="{cls.create} w-full sm:w-auto" onclick={() => (creating = true)}>
			Create task
		</button>
	</div>

	<div
		role="group"
		aria-label="Jump to a column"
		class="flex gap-2 overflow-x-auto min-[901px]:hidden"
	>
		{#each STATUSES as status (status)}
			<button
				type="button"
				class="inline-flex min-h-11 flex-none items-center gap-2 rounded-[99px] border px-3 text-[0.82rem] tabular-nums {showing ===
				status
					? 'border-accent font-semibold text-accent'
					: 'border-line text-mute'}"
				aria-current={showing === status ? 'true' : undefined}
				onclick={() => jump(status)}
			>
				{STATUS_LABEL[status]}
				<span>{columns[status].length}</span>
			</button>
		{/each}
	</div>

	<div
		bind:this={strip}
		onscroll={track}
		class="board-columns relative flex snap-x [scrollbar-gutter:stable] gap-4 overflow-x-auto pb-3 min-[901px]:snap-none"
	>
		{#each STATUSES as status (status)}
			<!-- Drag is a pointer convenience: every drag has a keyboard equivalent in the drawer. -->
			<section
				data-col={status}
				class="col w-[82vw] flex-none snap-start rounded-xl p-2 min-[901px]:w-auto min-[901px]:min-w-[220px] min-[901px]:flex-[1_1_0] {over ===
				status
					? 'drop-target'
					: ''}"
				aria-labelledby="col-{status}"
				ondragover={(e) => {
					e.preventDefault();
					over = status;
				}}
				ondragleave={() => (over = over === status ? null : over)}
				ondrop={(e) => {
					e.preventDefault();
					drop(status);
				}}
			>
				<h3 id="col-{status}" class="mb-3 {cls.h3}">
					{STATUS_LABEL[status]} — {columns[status].length}
				</h3>
				<ul class="stack flex min-h-[3rem] flex-col gap-3">
					{#each columns[status] as task (task.id)}
						<TaskCard
							{task}
							colour={ctx.colours.get(task.epic)?.className ?? ''}
							people={ctx.people}
							onopen={ctx.openTask}
							onassign={assign}
							ondragstart={(t: TaskState) => (dragging = t)}
						/>
					{:else}
						<li class="text-mute">Nothing here.</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>
</section>

{#if creating}
	<CreateTaskDrawer onclose={() => (creating = false)} />
{/if}
