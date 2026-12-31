<script lang="ts">
	import {
		attentionItems,
		estimateAccuracy,
		lastPhase,
		liveGates,
		phaseGate,
		phasePill,
		plural,
		readinessRows,
		sprintStatus,
		sprintTotals,
		tally,
		taskList,
		writes,
		type Pill
	} from '../api.ts';
	import { useCtx } from '../ctx.ts';
	import CopyButton from '../ui/CopyButton.svelte';
	import { cls } from '../ui/styles.ts';

	const ctx = useCtx();
	const tasks = $derived(taskList(ctx.index));
	const tone: Record<Pill['tone'], string> = {
		warn: cls.pillWarn,
		ok: cls.pillOk,
		accent: cls.pillAccent,
		muted: cls.pill
	};

	// --- tiles ------------------------------------------------------------------------------------
	const counted = $derived(tasks.filter((t) => !t.parked));
	const done = $derived(counted.filter((t) => t.done).length);
	const parkedCount = $derived(tasks.length - counted.length);
	const blockers = $derived(ctx.plan.blockers.length);
	const phase = $derived(ctx.plan.phases.find((p) => p.n === ctx.current));
	const gate = $derived(phaseGate(ctx.plan, ctx.board, ctx.index, ctx.current));
	const accuracy = $derived(estimateAccuracy(ctx.index));
	const completed = $derived(tasks.filter((t) => t.done).length);

	// --- attention and readiness --------------------------------------------------------------------
	const attention = $derived(attentionItems(ctx.plan));
	const live = $derived(liveGates(ctx.plan, ctx.board, ctx.index));
	const rows = $derived(readinessRows(ctx.plan, live));
	const stale = $derived(rows.filter((r) => !r.live).map((r) => r.name));
	const generated = $derived(ctx.plan.generatedAt.replace('T', ' ').slice(0, 16) + ' UTC');
	const gateDate = $derived(ctx.plan.generatedAt.slice(0, 10));

	// --- the advance panel --------------------------------------------------------------------------
	const last = $derived(lastPhase(ctx.plan));
	const next = $derived(ctx.plan.phases.find((p) => p.n === ctx.current + 1));
	const pendingAdvances = $derived(
		ctx.board.advances.filter((a) => a.consumed_at === null).sort((a, b) => b.phase - a.phase)
	);
	const latest = $derived(pendingAdvances[0]);
	const parkedCriteria = $derived(ctx.board.parkedCriteria.filter((c) => c.phase === ctx.current));
	const parkedTasks = $derived(gate.parkedTasks.length);
	let confirming = $state(false);
	let problem = $state('');

	async function act(run: () => Promise<unknown>) {
		problem = '';
		try {
			await ctx.write(run);
			return true;
		} catch (error) {
			problem = error instanceof Error ? error.message : 'That did not save.';
			return false;
		}
	}

	// --- sprints --------------------------------------------------------------------------------------
	let sprintName = $state('');
	let starts = $state('');
	let ends = $state('');
	let goal = $state('');
	let sprintProblem = $state('');
	let sprintDone = $state('');
	const suggested = $derived(`Sprint ${ctx.board.sprints.length + 1}`);

	async function createSprint(event: SubmitEvent) {
		event.preventDefault();
		sprintProblem = '';
		sprintDone = '';
		try {
			await ctx.write(() =>
				writes.sprint({
					name: sprintName.trim() || suggested,
					startsOn: starts,
					endsOn: ends,
					goal
				})
			);
			sprintDone = 'Sprint created.';
			sprintName = '';
			goal = '';
		} catch (error) {
			sprintProblem = error instanceof Error ? error.message : 'That did not save.';
		}
	}
	async function removeSprint(sprintId: number) {
		sprintProblem = '';
		sprintDone = '';
		try {
			await ctx.write(() => writes.sprintDelete({ sprintId }));
		} catch (error) {
			sprintProblem = error instanceof Error ? error.message : 'That did not save.';
		}
	}

	const glyph = (t: { done: boolean; parked: boolean }) => (t.done ? '✓' : t.parked ? '⏸' : '·');
</script>

<section class="flex flex-col gap-8">
	<div class="flex flex-col gap-3">
		<h2 class={cls.h2}>Status</h2>
		<p class={cls.lede}>Derived from state.json, generated {generated}.</p>
	</div>

	<!-- 1. Headline tiles: stat tiles, never charts. -->
	<div class="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-6">
		<article class="{cls.card} flex flex-col gap-1">
			<p class="text-[1.6rem] font-semibold tracking-[-0.02em] tabular-nums">
				{done} / {counted.length}
			</p>
			<p class={cls.h3}>Tasks done</p>
			<p class="text-[0.72rem] text-mute">
				across {ctx.plan.epics.length} epics{#if parkedCount > 0}, {parkedCount} parked{/if}
			</p>
		</article>
		<article class="{cls.card} flex flex-col gap-1">
			<p
				class="text-[1.6rem] font-semibold tracking-[-0.02em] tabular-nums {blockers > 0
					? 'text-warn'
					: ''}"
			>
				{blockers}
			</p>
			<p class={cls.h3}>Blocked</p>
			<p class="text-[0.72rem] text-mute">
				{blockers > 0 ? 'waiting on the user' : 'nothing stuck'}
			</p>
		</article>
		<article class="{cls.card} flex flex-col gap-1">
			<p class="text-[1.6rem] font-semibold tracking-[-0.02em] tabular-nums">
				Phase {ctx.current} of {ctx.plan.phases.length}
			</p>
			<p class={cls.h3}>{phase?.name}</p>
			<p class="text-[0.72rem] text-mute">
				{gate.criteriaMet} of {gate.criteria.length} exit criteria met
			</p>
		</article>
		<article class="{cls.card} flex flex-col gap-1">
			{#if accuracy.measured >= 10}
				<p class="text-[1.6rem] font-semibold tracking-[-0.02em] tabular-nums">
					{accuracy.within} of {accuracy.measured}
				</p>
				<p class={cls.h3}>Estimate accuracy</p>
				<p class="text-[0.72rem] text-mute">finished within their estimate</p>
			{:else}
				<p class="text-[1.6rem] font-semibold tracking-[-0.02em]">not enough data</p>
				<p class={cls.h3}>Estimate accuracy</p>
				<p class="text-[0.72rem] text-mute">
					needs ten completed tasks; {accuracy.measured} so far
				</p>
			{/if}
		</article>
	</div>

	<!-- 2. Needs attention, before readiness: obstacles above the score. -->
	<div class="flex flex-col gap-3">
		<h3 class="font-display text-[1.05rem]">Needs attention</h3>
		<p class={cls.lede}>
			What is in the way, first — before how ready the project is, because these are what decide it.
			Each carries a reference: run /epic ATT-… to turn one into an epic with tasks.
		</p>
		{#each attention as item (item.ref)}
			<article class="{cls.card} relative flex flex-col gap-2 overflow-hidden pl-5">
				<span
					class="absolute inset-y-0 left-0 w-[4px] {item.severity === 'critical'
						? 'bg-red'
						: 'bg-warn'}"
					aria-hidden="true"
				></span>
				<div class="flex flex-wrap items-center gap-2">
					<span
						class={item.severity === 'critical' ? `${cls.pill} border-red text-red` : cls.pillWarn}
					>
						{item.severity}
					</span>
					<p class="min-w-0 flex-1 font-semibold">{item.title}</p>
					<CopyButton
						text="/epic {item.ref}"
						title="Copy the reference"
						class="rounded-lg border border-line px-2 font-mono text-[0.72rem]"
					>
						{item.ref}
					</CopyButton>
				</div>
				<p class="text-[0.85rem] text-mute">Since {item.since} · holds up {item.epic}</p>
				<p>{item.nextAction}</p>
				<p class="text-[0.85rem]">
					<code>/epic {item.ref}</code>
					<span class="text-mute">creates the epic and tasks that address this</span>
				</p>
			</article>
		{:else}
			<p class={cls.empty}>No rules firing.</p>
		{/each}
	</div>

	<!-- 3. Deployment readiness: a checklist, never a percentage. -->
	<div class="flex flex-col gap-3">
		<h3 class="font-display text-[1.05rem]">Deployment readiness</h3>
		<p class="tabular-nums">{rows.filter((r) => r.met).length} of {rows.length} gates met.</p>
		<ul class="flex flex-col gap-2 font-mono text-[0.82rem]">
			{#each rows as row (row.name)}
				<!-- On a phone the reason drops under the name; beside it, it would squeeze the name to a letter a line. -->
				<li class="flex flex-wrap gap-x-2 gap-y-1 border-b border-line pb-2">
					<span class="flex-none basis-[2.2rem] {row.met ? 'text-green' : 'text-red'}">
						{row.met ? '[x]' : '[ ]'}
					</span>
					<span class="min-w-[8rem] flex-1">{row.name}</span>
					<span
						class="w-full min-w-0 pl-[2.7rem] text-mute sm:w-auto sm:max-w-[60%] sm:pl-0 sm:text-right"
					>
						{row.why}
					</span>
				</li>
			{/each}
		</ul>
		<p class={cls.note}>
			Exit criteria and tasks are computed live, so parking something updates them at once. {stale.join(
				', '
			)} come from the last /setup run ({gateDate}) — a browser cannot see a test run, a pull
			request, or whether a deploy happened, and guessing would be worse than deferring. A gate with
			no evidence stays unmet, never assumed green.
		</p>
	</div>

	<!-- 4. Sprint progress. -->
	<div class="flex flex-col gap-3">
		<h3 class="font-display text-[1.05rem]">Sprint progress</h3>
		{#if ctx.board.sprints.length === 0}
			<p class={cls.empty}>
				No sprints yet. A project without them is perfectly normal — create one below when a dated
				window is useful.
			</p>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-left tabular-nums">
					<thead class="text-[0.8rem] text-mute">
						<tr>
							<th class="py-2 pr-4 font-normal">Sprint</th>
							<th class="py-2 pr-4 font-normal">Dates</th>
							<th class="py-2 pr-4 font-normal">Status</th>
							<th class="py-2 pr-4 font-normal">Tasks</th>
							<th class="py-2 pr-4 font-normal">Points</th>
							<th class="py-2 font-normal"><span class="visually-hidden">Remove</span></th>
						</tr>
					</thead>
					<tbody>
						{#each ctx.board.sprints as sprint (sprint.id)}
							{@const totals = sprintTotals(sprint, ctx.index)}
							<tr class="border-t border-line align-top">
								<td class="py-2 pr-4">
									{sprint.name}
									{#if sprint.goal}<span class="block text-[0.8rem] text-mute">
											{sprint.goal}
										</span>{/if}
								</td>
								<td class="py-2 pr-4 whitespace-nowrap">{sprint.starts_on} → {sprint.ends_on}</td>
								<td class="py-2 pr-4">{sprintStatus(sprint, ctx.today)}</td>
								<td class="py-2 pr-4">{totals.doneTasks} / {totals.tasks}</td>
								<td class="py-2 pr-4">{totals.completed} / {totals.committed}</td>
								<td class="py-2">
									<button type="button" class={cls.linkish} onclick={() => removeSprint(sprint.id)}>
										Remove
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="max-w-[78ch] text-[0.85rem] text-mute">
				Completed over committed points. A task with no points still counts as a task — points alone
				would hide the unestimated work.
			</p>
		{/if}
		<form class="{cls.card} flex flex-col gap-3" onsubmit={createSprint}>
			<h4 class={cls.h3}>New sprint</h4>
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
				<label class={cls.label}>
					Name<input class={cls.field} bind:value={sprintName} placeholder="Sprint 1" />
				</label>
				<label class={cls.label}>
					Starts<input type="date" class={cls.field} bind:value={starts} />
				</label>
				<label class={cls.label}>
					Ends<input type="date" class={cls.field} bind:value={ends} />
				</label>
			</div>
			<div class="flex flex-wrap items-end gap-3">
				<label class="{cls.label} min-w-[12rem] flex-1">
					Goal<input class={cls.field} bind:value={goal} placeholder="Optional" />
				</label>
				<button type="submit" class={cls.action}>Create sprint</button>
			</div>
			{#if sprintProblem}<p role="alert" class="text-red">{sprintProblem}</p>{/if}
			{#if sprintDone}<p role="status" class="text-green">{sprintDone}</p>{/if}
		</form>
	</div>

	<!-- 5. Phases: read-only, every one collapsed. -->
	<div class="flex flex-col gap-3">
		<h3 class="font-display text-[1.05rem]">Phases</h3>
		<p class={cls.lede}>
			Phases come from the roadmap and are read-only here — /shape adds them. What this page can do
			is request an advance once the current phase is genuinely finished.
		</p>
		{#each ctx.plan.phases as p (p.n)}
			{@const pill = phasePill(ctx.plan, ctx.board, p)}
			{@const own = tasks.filter((t) => t.phase === p.n)}
			{@const count = tally(own)}
			<details
				class="rounded-xl border bg-paper {p.n === ctx.current ? 'border-accent' : 'border-line'}"
			>
				<summary class="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 p-4">
					<span class="caret text-mute" aria-hidden="true">▸</span>
					<span class="font-semibold">Phase {p.n} — {p.name}</span>
					<span class={tone[pill.tone]}>{pill.label}</span>
					<span class={cls.pill}>{count.done}/{count.required}</span>
					{#if count.parked > 0}<span class={cls.pillWarn}>{count.parked} parked</span>{/if}
				</summary>
				<div class="flex flex-col gap-3 p-4 pt-0">
					<p class={cls.lede}>{p.goal}</p>
					{#each ctx.plan.epics.filter((e) => e.phase === p.n) as epic (epic.title)}
						<div
							class="relative flex flex-col gap-1 pl-4 {ctx.colours.get(epic.title)?.className ??
								''}"
						>
							<span class="epic-edge absolute inset-y-0 left-0 w-[3px]" aria-hidden="true"></span>
							<p class="epic-text font-semibold">{epic.title}</p>
							{#each own.filter((t) => t.epic === epic.title) as task (task.id)}
								<p class="flex gap-2 {task.parked ? 'opacity-65' : task.done ? '' : 'text-mute'}">
									<span
										aria-hidden="true"
										class={task.done ? 'text-green' : task.parked ? 'text-warn' : ''}
									>
										{glyph(task)}
									</span>
									<span class="min-w-0">
										{task.text}
										{#if task.done && task.description}<span class="block text-[0.82rem] text-mute">
												{task.description}
											</span>{/if}
									</span>
								</p>
							{/each}
						</div>
					{:else}
						<p class={cls.empty}>No epics in this phase.</p>
					{/each}
				</div>
			</details>
		{/each}
	</div>

	<!-- 6. The advance panel. -->
	<div class="{cls.card} flex flex-col gap-4">
		{#if problem}<p role="alert" class="text-red">{problem}</p>{/if}

		{#if latest}
			<div class="{cls.note} {latest.forced ? 'border-red' : 'border-warn'} flex flex-col gap-2">
				<p>
					{#if latest.forced}
						Now on Phase {ctx.current}, advanced with work outstanding — Phase {latest.phase} was left
						with {latest.left_unfinished}. It is not recorded as finished.
					{:else}
						Now on Phase {ctx.current}, advanced here.
					{/if}
				</p>
				<p>
					<code>.idea/ROADMAP.md</code> still says Phase {ctx.plan.project.currentPhase} — the roadmap
					is written by <code>/setup</code>, which applies this on its next run. One writer for the
					plan.
				</p>
				<div>
					<button
						type="button"
						class={cls.linkish}
						onclick={() => act(() => writes.phaseWithdraw({ phase: latest.phase }))}
					>
						Step back to Phase {latest.phase}
					</button>
				</div>
			</div>
		{/if}

		{#if parkedTasks + parkedCriteria.length > 0}
			<div class="flex flex-col gap-2">
				<p>
					{plural(parkedTasks, 'task', 'tasks')} and {parkedCriteria.length === 1
						? '1 criterion'
						: `${parkedCriteria.length} criteria`} parked ({gate.parkedPoints} pts) — set aside, so this
					phase can move on without them. Parked is never counted as met: it records that you chose to
					skip something, which is a different claim from having done it.
				</p>
				{#if parkedCriteria.length > 0}
					<details>
						<summary class="min-h-11 cursor-pointer sm:min-h-0">
							{parkedCriteria.length === 1
								? '1 exit criterion'
								: `${parkedCriteria.length} exit criteria`} parked
						</summary>
						<ul class="flex flex-col gap-2 pt-2">
							{#each parkedCriteria as c (c.text)}
								<li class="flex flex-wrap items-baseline gap-3">
									<span class="min-w-0 flex-1">{c.text}</span>
									<button
										type="button"
										class={cls.linkish}
										onclick={() =>
											act(() =>
												writes.criterionPark({ phase: c.phase, text: c.text, parked: false })
											)}
									>
										Unpark
									</button>
								</li>
							{/each}
						</ul>
					</details>
				{/if}
			</div>
		{/if}

		{#if ctx.current >= last}
			<p>This is the last phase in the roadmap. <code>/shape</code> adds more.</p>
		{:else if gate.open}
			<p>
				Phase {ctx.current} is finished: every exit criterion met or parked, every task done or parked,
				nothing in flight.
			</p>
			<div>
				<button
					type="button"
					class={cls.create}
					onclick={() =>
						act(() => writes.phaseAdvance({ phase: ctx.current, eligible: true, force: false }))}
				>
					Advance to Phase {ctx.current + 1} — {next?.name}
				</button>
			</div>
		{:else}
			<div class="flex flex-col gap-3">
				<p><strong>Cannot advance yet.</strong> Phase {ctx.current} is not finished:</p>
				{#if gate.unmetCriteria.length > 0}
					<p>
						{gate.criteria.filter((c) => c.satisfied).length} of {gate.criteria.length} exit criteria
						satisfied. Outstanding — park one to move on without it:
					</p>
					<ul class="flex flex-col gap-2">
						{#each gate.unmetCriteria as c (c.text)}
							<li class="flex flex-wrap items-baseline gap-3">
								<span class="min-w-0 flex-1">{c.text}</span>
								<button
									type="button"
									class={cls.action}
									onclick={() =>
										act(() =>
											writes.criterionPark({ phase: ctx.current, text: c.text, parked: true })
										)}
								>
									Park
								</button>
							</li>
						{/each}
					</ul>
				{/if}
				<ul class="flex flex-col gap-1 text-mute tabular-nums">
					{#if gate.outstandingTasks.length > 0}<li>
							{plural(gate.outstandingTasks.length, 'task', 'tasks')} outstanding.
						</li>{/if}
					{#if gate.inFlight.length > 0}<li>
							{plural(gate.inFlight.length, 'task', 'tasks')} blocked or in progress.
						</li>{/if}
					{#if parkedTasks > 0}<li>
							{plural(parkedTasks, 'task', 'tasks')} parked and not counted.
						</li>{/if}
				</ul>
				<p class="max-w-[78ch] text-[0.85rem] text-mute">
					Exit criteria are the definition of a phase; tasks are the means. Parking a criterion
					moves the phase on without it, and records that you did — it never marks it met.
				</p>
				{#if !confirming}
					<div>
						<button
							type="button"
							class="{cls.action} {cls.danger}"
							onclick={() => (confirming = true)}
						>
							Advance to Phase {ctx.current + 1} anyway
						</button>
					</div>
				{:else}
					<div class="{cls.note} flex flex-col gap-3" role="alert">
						<p><strong>Advance to Phase {ctx.current + 1} anyway?</strong></p>
						<p>
							Phase {ctx.current} will be recorded as advanced with {gate.leftUnfinished}. It is not
							marked finished, and what was left is written into the roadmap by <code>/setup</code> rather
							than quietly dropped.
						</p>
						<div class="flex flex-wrap gap-3">
							<button
								type="button"
								class="{cls.action} {cls.danger}"
								onclick={async () => {
									if (
										await act(() =>
											writes.phaseAdvance({
												phase: ctx.current,
												eligible: false,
												force: true,
												leftUnfinished: gate.leftUnfinished
											})
										)
									)
										confirming = false;
								}}
							>
								Yes, advance with work outstanding
							</button>
							<button type="button" class={cls.action} onclick={() => (confirming = false)}>
								Cancel
							</button>
						</div>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<!-- 7. The closing note: the sentence that stops the next build adding a chart. -->
	<p class="max-w-[78ch] text-mute">
		No burndown, no velocity, no projected completion date.
		{#if completed === 1}
			{ctx.plan.phases.length} phases and 1 completed task cannot support a forecast, and a projection
			drawn in the same style as a measurement is not honest.
		{:else}
			{ctx.plan.phases.length} phases and {completed} completed tasks cannot support a forecast, and a
			projection drawn in the same style as a measurement is not honest.
		{/if}
	</p>
</section>
