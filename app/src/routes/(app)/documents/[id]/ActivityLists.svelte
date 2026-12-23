<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import type { ChecksShown } from '#lib/server/findings/shown.ts';
	import type { DocumentPending } from '#lib/server/rounds/pending.ts';
	import { problemBox } from '#lib/ui/styles.ts';
	import type { Parts } from './parts.ts';
	import { type FormAnswer } from './forms.svelte.ts';
	import Pending from './Pending.svelte';
	import Saved from './Saved.svelte';

	/**
	 * What waits and what clashes (ADR-0018), the same in the panel beside a document and on the activity's
	 * own page: that is where people answer. What changed comes after, in `children`: in the panel the latest
	 * few changes, a line each (LatestChanges), and on the activity's own page every change in full (History),
	 * whose code the document page never loads (ADR-0047).
	 */
	let {
		pending,
		checks,
		parts,
		fullPage = false,
		children
	}: {
		pending: DocumentPending;
		checks: ChecksShown;
		parts: Parts;
		fullPage?: boolean;
		/** What changed: the latest few in the panel, every change on the activity's own page. */
		children: Snippet;
	} = $props();

	// In the panel, under its own title and inside its edges; on a page of its own, straight under the h1.
	const heading = $derived(fullPage ? 'h2' : 'h3');
	const pad = $derived(fullPage ? '' : 'px-6');

	// The answer to the last clash, when that was the last one and it is gone: Conflicts is not loaded then.
	const form = $derived(page.form as FormAnswer);

	const sectionTitle = $derived(
		`flex items-center gap-2 ${pad} pt-7 pb-3 font-sans text-sm font-semibold text-mute`
	);
	const count = 'rounded-md bg-soft px-1.5 py-0.5 text-xs font-medium text-mute';
</script>

<section aria-labelledby="pending-heading">
	<svelte:element this={heading} id="pending-heading" class={sectionTitle}>
		Pending <span class={count}>{pending.count}</span>
		{#if pending.forYou > 0}
			<span class="text-xs font-medium text-ink">
				{pending.forYou === 1 ? '1 waits' : `${pending.forYou} wait`} for your answer
			</span>
		{/if}
	</svelte:element>
	<Pending {pending} {pad} {checks} {parts} />
</section>

<section aria-labelledby="conflicts-heading">
	<svelte:element this={heading} id="conflicts-heading" class={sectionTitle}>
		Conflicts <span class={count}>{pending.clashCount}</span>
		{#if pending.clashesForYou > 0}
			<span class="text-xs font-medium text-ink">
				{pending.clashesForYou === 1 ? '1 waits' : `${pending.clashesForYou} wait`} for you
			</span>
		{/if}
	</svelte:element>
	{#if parts.Conflicts}
		<parts.Conflicts {pending} {pad} {parts} />
	{:else}
		{#if form?.where?.startsWith('clash:')}
			<div class="{pad} pb-5">
				{#if form.problem}
					<p role="alert" class={problemBox}>{form.problem}</p>
				{:else if form.saved}
					<Saved {form} gone />
				{/if}
			</div>
		{/if}
		<p class="{pad} text-sm leading-relaxed text-mute">No clashes.</p>
	{/if}
</section>

{@render children()}
