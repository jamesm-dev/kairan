<script lang="ts">
	import { humanDuration, type Assignee, type TaskState } from '../api.ts';
	import { cls } from './styles.ts';

	let {
		task,
		colour,
		people,
		onopen,
		onassign,
		ondragstart
	}: {
		task: TaskState;
		colour: string;
		people: Assignee[];
		onopen: (id: string, opener: HTMLElement) => void;
		onassign: (task: TaskState) => void;
		ondragstart: (task: TaskState) => void;
	} = $props();

	const owners = $derived(
		task.assigneeIds.map((id) => people.find((p) => p.id === id)).filter((p) => p !== undefined)
	);
	const initials = (name: string) =>
		name
			.split(/\s+/)
			.map((part) => part[0])
			.join('')
			.slice(0, 2)
			.toUpperCase();
	const showEffort = $derived(task.estimateMin !== null || task.actualMin !== null);
	const over = $derived(
		task.estimateMin !== null && task.actualMin !== null && task.actualMin > task.estimateMin
	);
</script>

<!-- A list item holding a button: the whole card opens the drawer. Dragging is a pointer convenience; the drawer's Move control is the keyboard path. -->
<li
	class="relative cursor-grab overflow-hidden rounded-xl border border-line bg-paper p-4 pl-[21px] active:cursor-grabbing has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-offset-2 has-[button:focus-visible]:outline-accent {colour}"
	draggable="true"
	ondragstart={(e) => {
		e.dataTransfer?.setData('text/plain', task.id);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
		ondragstart(task);
	}}
>
	<span class="epic-edge absolute inset-y-0 left-0 w-[4px]" aria-hidden="true"></span>
	<!-- Under the content, not around it: a button inside a button is invalid. -->
	<button
		type="button"
		class="absolute inset-0 cursor-[inherit]"
		onclick={(e) => onopen(task.id, e.currentTarget)}
	>
		<span class="visually-hidden">Open {task.text}</span>
	</button>
	<div class="pointer-events-none relative flex flex-col gap-2">
		<div class="flex flex-wrap items-center gap-2">
			<span class={cls.mono}>{task.noId ? 'no id' : task.id}</span>
			<span class="text-[0.72rem] tracking-[0.06em] text-mute uppercase">
				{task.priority}
				{#if task.priorityOverridden}<span title="Priority set by a person" aria-hidden="true">
						•
					</span>{/if}
			</span>
			{#if task.parked}
				<span class={cls.pillWarn} title="Set aside; excluded from the phase requirement">
					parked
				</span>
			{:else if task.overridden}
				<span class={cls.pill} title="Status set by a person, not the plan">moved</span>
			{/if}
		</div>
		<p class="line-clamp-2 font-semibold">{task.text}</p>
		{#if task.description}
			<p class="truncate text-[0.82rem] text-mute">{task.description}</p>
		{/if}
		<span class="epic-chip w-fit max-w-full truncate rounded-[99px] border px-2 text-[0.72rem]">
			{task.epic}
		</span>
		<div class="flex flex-wrap items-center gap-2">
			{#if owners.length > 0}
				<span
					class="flex"
					role="img"
					aria-label="Assigned to {owners.map((o) => o.name).join(' and ')}"
				>
					{#each owners.slice(0, 3) as owner, i (owner.id)}
						<span
							class="flex size-[1.55rem] items-center justify-center rounded-full border border-line bg-soft text-[0.62rem] {i >
							0
								? 'ml-[-0.45rem]'
								: ''}"
						>
							{initials(owner.name)}
						</span>
					{/each}
					{#if owners.length > 3}<span class="ml-1 text-[0.72rem] text-mute">
							+{owners.length - 3}
						</span>{/if}
				</span>
			{:else}
				<!-- A 44px target for a thumb around a 25px circle; the negative margin keeps the card's rhythm. -->
				<button
					type="button"
					class="pointer-events-auto relative z-[1] -m-2.5 grid size-11 place-items-center rounded-full"
					onclick={() => onassign(task)}
				>
					<span
						class="size-[1.55rem] rounded-full border border-dashed border-mute"
						aria-hidden="true"
					></span>
					<span class="visually-hidden">Assign {task.text}</span>
				</button>
			{/if}
			<span class="ml-auto flex items-center gap-3 text-[0.72rem] text-mute tabular-nums">
				{#if showEffort}
					<span>
						{humanDuration(task.estimateMin)} /
						<span class={over ? 'text-warn' : ''}>{humanDuration(task.actualMin)}</span>
					</span>
				{/if}
				{#if task.points !== null}
					<span>{task.points} {task.points === 1 ? 'pt' : 'pts'}</span>
				{/if}
			</span>
		</div>
		{#if task.unverified}
			<span class="text-[0.72rem] text-warn">done · unverified</span>
		{:else if task.unconfirmed}
			<span class="text-[0.72rem] text-warn">done · unconfirmed</span>
		{/if}
	</div>
</li>
