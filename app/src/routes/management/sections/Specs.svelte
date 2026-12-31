<script lang="ts">
	import { matchesSearch, phasePill, tally, taskList, type Pill } from '../api.ts';
	import { useCtx } from '../ctx.ts';
	import SearchBox from '../ui/SearchBox.svelte';
	import { cls } from '../ui/styles.ts';
	import { here, setParams } from '../urlstate.ts';

	const ctx = useCtx();
	const q = $derived(here().searchParams.get('sq') ?? '');
	const tasks = $derived(taskList(ctx.index));
	const tone: Record<Pill['tone'], string> = {
		warn: cls.pillWarn,
		ok: cls.pillOk,
		accent: cls.pillAccent,
		muted: cls.pill
	};

	const epics = $derived(
		ctx.plan.epics.map((epic) => {
			const own = tasks.filter((t) => t.epic === epic.title);
			return {
				epic,
				own,
				matches: matchesSearch(
					q,
					epic.title,
					epic.theme,
					epic.sources.join(' '),
					...own.flatMap((t) => [t.id, t.text])
				)
			};
		})
	);
	const found = $derived(epics.filter((e) => e.matches).length);
</script>

<section class="flex flex-col gap-4">
	<h2 class={cls.h2}>Specs</h2>
	<p class={cls.lede}>
		Every epic, derived from .idea/epics/. Structure is never editable here — changing the plan is
		/shape. Counts read done / still required: parked work leaves the denominator, and is shown
		separately rather than vanishing.
	</p>
	<SearchBox
		label="Search epics"
		placeholder="Search epics, tasks, themes, TSK-…"
		value={q}
		onchange={(value: string) => setParams({ sq: value })}
		shown={found}
		total={epics.length}
		noun="epics"
	/>
	{#if q.trim() && found === 0}<p class={cls.empty}>Nothing matches that search.</p>{/if}

	{#each ctx.plan.phases as phase (phase.n)}
		{@const pill = phasePill(ctx.plan, ctx.board, phase)}
		{@const here = epics.filter((e) => e.epic.phase === phase.n)}
		<div class="flex flex-col gap-3">
			<h3 class="flex flex-wrap items-center gap-2 font-display text-[1.05rem]">
				Phase {phase.n} — {phase.name}
				<span class={tone[pill.tone]}>{pill.label}</span>
			</h3>
			<p class={cls.lede}>{phase.goal}</p>
			{#each here.filter((e) => e.matches) as { epic, own } (epic.title)}
				{@const count = tally(own)}
				<details
					class="rounded-xl border border-line bg-paper {ctx.colours.get(epic.title)?.className ??
						''} relative overflow-hidden pl-[4px]"
					open={phase.n === ctx.current}
				>
					<span class="epic-edge absolute inset-y-0 left-0 w-[4px]" aria-hidden="true"></span>
					<summary
						class="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 p-4 pb-3"
					>
						<span class="caret text-mute" aria-hidden="true">▸</span>
						<span class="epic-text font-semibold">{epic.title}</span>
						<span class={cls.pill}>{count.done}/{count.required}</span>
						{#if count.parked > 0}<span class={cls.pillWarn}>{count.parked} parked</span>{/if}
						<span class={cls.pill}>{epic.status}</span>
					</summary>
					<div class="flex flex-col gap-3 p-4 pt-1">
						<p class="text-mute">
							Theme: {epic.theme}
							{#if epic.sources.length > 0}· From: {epic.sources.join(', ')}{/if}
						</p>
						<ul class="flex flex-col gap-2">
							{#each own as task (task.id)}
								<li class="flex flex-col {task.parked ? 'opacity-65' : ''}">
									<span
										class="flex flex-wrap items-baseline gap-2 {task.done || task.parked
											? ''
											: 'text-mute'}"
									>
										<span
											aria-hidden="true"
											class={task.done ? 'text-green' : task.parked ? 'text-warn' : ''}
										>
											{task.done ? '✓' : task.parked ? '⏸' : '·'}
										</span>
										<span class="min-w-0 flex-1">{task.text}</span>
										<span class={cls.mono}>{task.noId ? 'no id' : task.id}</span>
										{#if task.points !== null}<span class={cls.pill}>
												{task.points}
												{task.points === 1 ? 'pt' : 'pts'}
											</span>{/if}
									</span>
									{#if task.done && task.description}
										<span class="pl-5 text-[0.82rem] text-mute">{task.description}</span>
									{/if}
								</li>
							{/each}
						</ul>
					</div>
				</details>
			{/each}
			{#if here.length === 0}<p class={cls.empty}>No epics in this phase.</p>{/if}
		</div>
	{/each}
</section>
