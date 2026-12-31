<script lang="ts">
	import type { PendingStep } from '#lib/server/rounds/pending.ts';
	import Diff from '#lib/ui/Diff.svelte';

	/**
	 * The steps a change touches, each old against new: the same in Pending and in History, so they never
	 * disagree about what a change does. `more`: how many more it touches than are shown. `renumbered`: how
	 * many others it only gives another number.
	 */
	let {
		steps,
		more,
		renumbered = 0
	}: { steps: PendingStep[]; more: number; renumbered?: number } = $props();

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	// Places count headings too, so only the direction and the distance are said, not the place numbers.
	const moved = (from: number, to: number) =>
		`Moved ${to < from ? 'up' : 'down'} ${plural(Math.abs(to - from), 'place', 'places')}`;
	const stepLabel = (step: PendingStep) =>
		step.kind === 'title'
			? 'Title'
			: step.kind === 'version'
				? 'The version taken'
				: step.kind === 'added'
					? 'New step'
					: step.kind === 'removed'
						? 'Removed step'
						: step.kind === 'moved'
							? moved(step.from ?? 0, step.to ?? 0)
							: 'Changed step';
</script>

{#each steps as step, i (i)}
	<div class="space-y-1.5">
		<p class="text-xs font-medium text-mute">
			{stepLabel(step)}
			{#if step.since}
				<span class="text-warn">
					· changed by {step.since === 'owner' ? 'the owner' : 'someone else'} since
				</span>
			{/if}
		</p>
		{#if step.lines.length > 0}<Diff lines={step.lines} />{/if}
		{#if step.partial}
			<p class="text-xs text-mute">Only the start of this step is shown.</p>
		{/if}
	</div>
{/each}
{#if more > 0}
	<p class="text-xs text-mute">and {plural(more, 'more step', 'more steps')}</p>
{/if}
{#if renumbered > 0}
	<p class="text-xs text-mute">
		{plural(renumbered, 'other step only gets a', 'other steps only get a')} new number
	</p>
{/if}
