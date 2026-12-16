<script lang="ts" module>
	export const PANEL = 'activity-panel';
	export const FOLD_FORM = 'activity-fold';
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { DocumentHistory, HistoryStep } from '#lib/server/documents/history.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Diff from '#lib/ui/Diff.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	/**
	 * What waits, what clashes and what changed, beside the document (ADR-0018). From `xl` up it sits
	 * beside the text until folded away; on smaller screens it is a drawer over the page. It only reads:
	 * History comes from the record, each change shown old against new.
	 */
	let {
		history,
		docked,
		documentId
	}: { history: DocumentHistory; docked: boolean; documentId: string } = $props();

	// The server does not know the reader's time zone, so it writes times in UTC. The browser then
	// corrects them.
	let timeZone = $state<string | undefined>('UTC');
	onMount(() => (timeZone = undefined));
	const when = $derived(
		new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone })
	);
	const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	// Places count headings too, so only the direction and the distance are said, not the place numbers.
	const moved = (from: number, to: number) =>
		`Moved ${to < from ? 'up' : 'down'} ${plural(Math.abs(to - from), 'place', 'places')}`;
	const stepLabel = (step: HistoryStep) =>
		step.kind === 'title'
			? 'Title'
			: step.kind === 'added'
				? 'New step'
				: step.kind === 'removed'
					? 'Removed step'
					: step.kind === 'moved'
						? moved(step.from ?? 0, step.to ?? 0)
						: 'Changed step';

	const here = $derived(resolve('/(app)/documents/[id]', { id: documentId }));
	const newest = $derived(!page.url.searchParams.has('older'));

	const close =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
	const sectionTitle =
		'flex items-center gap-2 px-6 pt-7 pb-3 font-sans text-sm font-semibold text-mute';
	const count = 'rounded-md bg-soft px-1.5 py-0.5 text-xs font-medium text-mute';
</script>

<aside
	popover
	id={PANEL}
	class="drawer activity"
	data-docked={docked}
	aria-labelledby="activity-heading"
>
	<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
		<h2 id="activity-heading" class="font-sans text-base font-semibold">Activity</h2>
		<button
			type="button"
			popovertarget={PANEL}
			popovertargetaction="hide"
			aria-label="Close"
			class="{close} xl:hidden"
		>
			<Icon name="close" />
		</button>
		<button
			type="submit"
			form={FOLD_FORM}
			aria-label="Fold the activity panel away"
			class="{close} max-xl:hidden"
		>
			<Icon name="chevron-right" />
		</button>
	</div>

	<div class="flex-1 overflow-y-auto pb-10">
		<section aria-labelledby="pending-heading">
			<h3 id="pending-heading" class={sectionTitle}>Pending <span class={count}>0</span></h3>
			<p class="px-6 text-sm leading-relaxed text-mute">
				Nothing is waiting. A submitted change becomes official at once.
			</p>
		</section>

		<section aria-labelledby="conflicts-heading">
			<h3 id="conflicts-heading" class={sectionTitle}>Conflicts <span class={count}>0</span></h3>
			<p class="px-6 text-sm leading-relaxed text-mute">No clashes.</p>
		</section>

		<section aria-labelledby="history-heading" id="history">
			<h3 id="history-heading" class={sectionTitle}>History</h3>
			{#if !newest}
				<p class="px-6 pb-3 text-sm">
					<a class="underline underline-offset-4" href="{here}#history">Back to the newest</a>
				</p>
			{/if}
			{#if history.entries.length === 0}
				<p class="px-6 text-sm text-mute">Nothing yet.</p>
			{:else}
				<ol role="list" aria-label="Changes, newest first" class="space-y-7 px-6">
					{#each history.entries as entry, e (e)}
						<li class="space-y-3">
							<div class="flex items-start gap-3">
								<Avatar name={entry.who} size="sm" />
								<div class="min-w-0 flex-1">
									<p class="text-sm leading-snug">
										<span class="font-medium">{entry.you ? 'You' : entry.who}</span>
										{lowerFirst(entry.title)}{entry.asOwner ? ', as the owner' : ''}{entry.viaAgent
											? ', through an agent'
											: ''}
									</p>
									<p class="mt-0.5 text-xs text-mute">
										<time datetime={entry.at.toISOString()}>{when.format(entry.at)}</time>
									</p>
								</div>
							</div>
							{#if entry.reason}
								<p class="rounded-lg bg-soft px-3.5 py-2.5 text-sm leading-relaxed">
									{entry.reason}
								</p>
							{/if}
							{#if entry.notes.length > 0}
								<ul role="list" class="space-y-1 text-sm text-mute">
									{#each entry.notes as note, i (i)}<li>{note}</li>{/each}
								</ul>
							{/if}
							{#each entry.steps as step, i (i)}
								<div class="space-y-1.5">
									<p class="text-xs font-medium text-mute">{stepLabel(step)}</p>
									{#if step.lines.length > 0}<Diff lines={step.lines} />{/if}
									{#if step.partial}
										<p class="text-xs text-mute">Only the start of this step is shown.</p>
									{/if}
								</div>
							{/each}
							{#if entry.more > 0}
								<p class="text-xs text-mute">
									and {plural(entry.more, 'more step', 'more steps')}
								</p>
							{/if}
						</li>
					{/each}
				</ol>
				{#if history.older !== null}
					<p class="px-6 pt-7 text-sm">
						<a class="underline underline-offset-4" href="{here}?older={history.older}#history">
							Older changes
						</a>
					</p>
				{/if}
			{/if}
		</section>
	</div>
</aside>
