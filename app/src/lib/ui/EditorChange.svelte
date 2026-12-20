<script lang="ts">
	import type { ReviewChange } from '#lib/server/editor/index.ts';
	import { badge, panel } from '#lib/ui/styles.ts';

	/** One change in the review: the Markdown before and after, as source, so nothing is hidden by styling. */
	let {
		change,
		movedText = '',
		note = ''
	}: { change: ReviewChange; movedText?: string; note?: string } = $props();

	const code =
		'whitespace-pre-wrap break-words rounded-lg px-3 py-2 font-mono text-sm leading-relaxed';
	// trimEnd, not /\s+$/: that search costs the square of a long run of blank space inside the text.
	const tidy = (s: string) => s.trimEnd();
</script>

{#snippet before(text: string)}
	<div>
		<p class="mb-1 text-xs font-medium text-mute">Before</p>
		<pre class="{code} bg-red/10 line-through">{tidy(text)}</pre>
	</div>
{/snippet}
{#snippet after(text: string)}
	<div>
		<p class="mb-1 text-xs font-medium text-mute">After</p>
		<pre class="{code} bg-hi">{tidy(text)}</pre>
	</div>
{/snippet}

<li class="{panel} space-y-3 p-4 sm:p-5">
	{#if note}<p class="text-sm font-medium">{note}</p>{/if}
	{#if change.type === 'edit'}
		<span class={badge}>Edited</span>
		{@render before(change.before)}
		{@render after(change.after)}
	{:else if change.type === 'add'}
		<span class={badge}>Added</span>
		{@render after(change.text)}
	{:else if change.type === 'remove'}
		<span class={badge}>Removed</span>
		{@render before(change.before)}
	{:else}
		<span class={badge}>Moved</span>
		<p class="text-sm">Moved from block {change.from + 1} to {change.to + 1}</p>
		{#if movedText}<pre class="{code} bg-soft">{tidy(movedText)}</pre>{/if}
	{/if}
</li>
