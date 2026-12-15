<script lang="ts">
	import { PRIORITIES, writes, type Priority } from '../api.ts';
	import { useCtx } from '../ctx.ts';
	import Drawer from './Drawer.svelte';
	import { cls } from './styles.ts';

	let { onclose }: { onclose: () => void } = $props();
	const ctx = useCtx();

	// Nothing typed is ever lost: a refusal renders inline and the fields keep their values.
	let title = $state('');
	let epic = $state('');
	let points = $state('3');
	let priority = $state<Priority>('normal');
	let description = $state('');
	let errors = $state<Record<string, string>>({});
	let server = $state('');

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		errors = {};
		server = '';
		if (!title.trim()) errors.title = 'A task needs a title.';
		if (!epic) errors.epic = 'Pick the epic this belongs to.';
		if (points.trim() === '')
			errors.points = 'Give it points — capacity is the sum of points on open tasks.';
		if (Object.keys(errors).length > 0) return;
		try {
			await ctx.write(async () => {
				// The task is written with an ADH- id first, then its points.
				const { taskId } = await writes.authored({ title, epic, description, priority });
				await writes.task({ taskId, points: Number(points) });
			});
			onclose();
		} catch (error) {
			server = error instanceof Error ? error.message : 'That did not save.';
		}
	}
</script>

<Drawer label="Create task" {onclose}>
	{#snippet status()}
		<p role="status" aria-live="polite" class="min-h-[1.5em] text-[0.85rem] text-red">{server}</p>
	{/snippet}
	<p class="text-mute">
		This is an ad-hoc task. It lives in board.db only and stays invisible to /shape and /setup until
		promoted, so it is never mistaken for the agreed plan.
	</p>
	<form class="flex flex-col gap-4" onsubmit={submit} novalidate>
		<label class={cls.label}>
			Title
			<input class={cls.field} bind:value={title} placeholder="What needs doing" />
			{#if errors.title}<span class="text-red">{errors.title}</span>{/if}
		</label>
		<label class={cls.label}>
			Epic
			<select class={cls.field} bind:value={epic}>
				<option value="">Choose an epic…</option>
				{#each ctx.plan.epics as e (e.title)}
					<option value={e.title}>Phase {e.phase} — {e.title}</option>
				{/each}
			</select>
			{#if errors.epic}<span class="text-red">{errors.epic}</span>{/if}
		</label>
		<label class={cls.label}>
			Points
			<input type="number" min="0" class={cls.field} bind:value={points} />
			{#if errors.points}<span class="text-red">{errors.points}</span>{/if}
		</label>
		<label class={cls.label}>
			Priority
			<select class={cls.field} bind:value={priority}>
				{#each PRIORITIES as p (p)}<option value={p}>{p}</option>{/each}
			</select>
		</label>
		<label class={cls.label}>
			Description
			<input class={cls.field} bind:value={description} placeholder="Optional" />
		</label>
		<div class="flex gap-3">
			<button type="submit" class={cls.create}>Create task</button>
			<button type="button" class={cls.action} onclick={onclose}>Cancel</button>
		</div>
	</form>
</Drawer>
