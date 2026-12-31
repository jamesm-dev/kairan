<script lang="ts">
	import { isOpen, matchesSearch, plural, taskList, writes } from '../api.ts';
	import { useCtx } from '../ctx.ts';
	import SearchBox from '../ui/SearchBox.svelte';
	import { cls } from '../ui/styles.ts';
	import { here, setParams } from '../urlstate.ts';

	const ctx = useCtx();
	const q = $derived(here().searchParams.get('tq') ?? '');
	const tasks = $derived(taskList(ctx.index));

	// Every figure reads the shared index: parking a task removes it from the load at once, because
	// set aside is not pending. Points are credited on done, and never divided between assignees.
	const members = $derived(
		ctx.people.map((person) => {
			const mine = tasks.filter((t) => t.assigneeIds.includes(person.id));
			const open = mine.filter(isOpen);
			return {
				person,
				mine,
				open: open.length,
				load: open.reduce((sum, t) => sum + (t.points ?? 0), 0),
				unpointed: open.filter((t) => t.points === null).length,
				completed: mine.filter((t) => t.done).reduce((sum, t) => sum + (t.points ?? 0), 0)
			};
		})
	);
	const visible = $derived(
		members.filter((m) =>
			matchesSearch(
				q,
				m.person.name,
				m.person.handle,
				...m.mine.flatMap((t) => [t.id, t.text, t.epic])
			)
		)
	);

	let name = $state('');
	let handle = $state('');
	let problem = $state('');

	async function add(event: SubmitEvent) {
		event.preventDefault();
		problem = '';
		try {
			await ctx.write(() => writes.assignee({ name, handle }));
			name = '';
			handle = '';
		} catch (error) {
			problem = error instanceof Error ? error.message : 'That did not save.';
		}
	}
</script>

<section class="flex flex-col gap-4">
	<h2 class={cls.h2}>Team</h2>
	<p class={cls.lede}>Who is on what. Names live in board.db, never in .idea/.</p>
	{#if ctx.people.length === 0}
		<p class={cls.note}>
			No one has been added yet. This is a single-person project by design — SPECS.md names one user
			and rules out accounts entirely — so this section may stay empty, and that is a correct result
			rather than missing data.
		</p>
	{:else}
		<SearchBox
			label="Search people"
			placeholder="Search people, tasks, epics, TSK-…"
			value={q}
			onchange={(value: string) => setParams({ tq: value })}
			shown={visible.length}
			total={members.length}
			noun="people"
		/>
	{/if}

	<div class={cls.cards}>
		{#each visible as m (m.person.id)}
			<article class="{cls.card} flex flex-col gap-2">
				<p class="font-semibold">
					{m.person.name}
					{#if m.person.handle}<span class={cls.mono}>@{m.person.handle}</span>{/if}
				</p>
				<p class="tabular-nums">
					<span class="text-[1.6rem] font-semibold tracking-[-0.02em]">{m.load} pts</span>
					{#if m.open === 1}across 1 open task{:else}across {m.open} open tasks{/if}
				</p>
				<p class="text-mute tabular-nums">
					{m.completed} pts completed · {plural(m.mine.length, 'task', 'tasks')} assigned
				</p>
				{#if m.unpointed > 0}
					<p class="text-warn">
						{#if m.unpointed === 1}1 open task{:else}{m.unpointed} open tasks{/if} unpointed — the load
						above is short by an unknown amount
					</p>
				{/if}
				<ul class="flex flex-col gap-2">
					{#each m.mine as task (task.id)}
						<li
							class="flex flex-wrap items-baseline gap-x-2 gap-y-1 {task.parked
								? 'opacity-65'
								: ''}"
						>
							<span class={cls.mono}>{task.id}</span>
							<span class="min-w-0 flex-1">{task.text}</span>
							<span
								class="epic-chip rounded-[99px] border px-2 text-[0.72rem] {ctx.colours.get(
									task.epic
								)?.className ?? ''}"
							>
								{task.epic}
							</span>
						</li>
					{:else}
						<li class={cls.empty}>Nothing assigned.</li>
					{/each}
				</ul>
			</article>
		{/each}
	</div>

	<!-- On a phone each field takes the full width and the button sits under them, not squeezed beside. -->
	<form class="{cls.card} flex flex-wrap items-end gap-3" onsubmit={add}>
		<label class="{cls.label} min-w-48 flex-1 sm:flex-none">
			Name
			<input class={cls.field} bind:value={name} required />
		</label>
		<label class="{cls.label} min-w-48 flex-1 sm:flex-none">
			GitHub handle (optional)
			<input class={cls.field} bind:value={handle} />
		</label>
		<button type="submit" class="{cls.action} w-full sm:w-auto">Add person</button>
		{#if problem}<p role="alert" class="w-full text-red">{problem}</p>{/if}
	</form>
</section>
