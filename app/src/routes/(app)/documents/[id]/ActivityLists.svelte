<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import type { DocumentHistory, HistoryStep } from '#lib/server/documents/history.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Diff from '#lib/ui/Diff.svelte';

	/**
	 * What waits, what clashes and what changed (ADR-0018), the same in the panel beside a document and on
	 * the activity's own page. It only reads: History comes from the record, each change shown old against
	 * new. `base` is the page it is on, which its links to older changes lead back to.
	 */
	let {
		history,
		base,
		fullPage = false
	}: { history: DocumentHistory; base: string; fullPage?: boolean } = $props();

	// In the panel, under its own title and inside its edges; on a page of its own, straight under the h1.
	const heading = $derived(fullPage ? 'h2' : 'h3');
	const pad = $derived(fullPage ? '' : 'px-6');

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

	const newest = $derived(!page.url.searchParams.has('older'));

	const sectionTitle = $derived(
		`flex items-center gap-2 ${pad} pt-7 pb-3 font-sans text-sm font-semibold text-mute`
	);
	const count = 'rounded-md bg-soft px-1.5 py-0.5 text-xs font-medium text-mute';
</script>

<section aria-labelledby="pending-heading">
	<svelte:element this={heading} id="pending-heading" class={sectionTitle}>
		Pending <span class={count}>0</span>
	</svelte:element>
	<p class="{pad} text-sm leading-relaxed text-mute">
		Nothing is waiting. A submitted change becomes official at once.
	</p>
</section>

<section aria-labelledby="conflicts-heading">
	<svelte:element this={heading} id="conflicts-heading" class={sectionTitle}>
		Conflicts <span class={count}>0</span>
	</svelte:element>
	<p class="{pad} text-sm leading-relaxed text-mute">No clashes.</p>
</section>

<section aria-labelledby="history-heading" id="history">
	<svelte:element this={heading} id="history-heading" class={sectionTitle}>History</svelte:element>
	{#if !newest}
		<p class="{pad} pb-3 text-sm">
			<!-- `base` comes from resolve(), in the page this is on. -->
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a class="underline underline-offset-4" href="{base}#history">Back to the newest</a>
		</p>
	{/if}
	{#if history.entries.length === 0}
		<p class="{pad} text-sm text-mute">Nothing yet.</p>
	{:else}
		<ol role="list" aria-label="Changes, newest first" class="space-y-7 {pad}">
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
			<p class="{pad} pt-7 text-sm">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a class="underline underline-offset-4" href="{base}?older={history.older}#history">
					Older changes
				</a>
			</p>
		{/if}
	{/if}
</section>
