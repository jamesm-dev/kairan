<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Moment from '#lib/ui/Moment.svelte';
	import { problemBox, solidSm } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const view = $derived(data.view);
	const here = $derived(resolve('/(app)/documents/[id]', { id: data.documentId }));

	// A writable $derived, not a value attribute: what was typed comes back after a refusal.
	let words = $derived(form?.words ?? view.words);
	let reason = $derived(form?.reason ?? '');
	let pending = $state(false);
</script>

<svelte:head>
	<title>Ask to reopen a line · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<h1 class="font-sans text-xl font-semibold">Ask to reopen a line</h1>

<!-- The record comes first: what was decided, and why, before asking to undo it. -->
<section aria-labelledby="record-heading" class="mt-6 rounded-2xl border border-line p-4 sm:p-6">
	<h2 id="record-heading" class="font-sans text-base font-semibold">Why it says this</h2>
	<p class="mt-3 border-l-2 border-line pl-3 break-words whitespace-pre-line text-mute">
		{view.words}
	</p>
	<p class="mt-3 text-sm text-mute">
		{view.reopened === 0
			? 'Nobody has asked to reopen this line before.'
			: view.reopened === 1
				? 'This line has been reopened once before.'
				: `This line has been reopened ${view.reopened} times before.`}
	</p>
	{#if view.record.entries.length === 0}
		<p class="mt-4">Nothing has been recorded about this line.</p>
	{:else}
		<p class="mt-4 text-sm text-mute">
			{view.record.total === 1 ? '1 entry' : `${view.record.total} entries`}, the oldest first.
			{#if view.record.earlier !== null}Earlier ones are on the line's own page.{/if}
		</p>
		<ol role="list" aria-label="This line, oldest first" class="mt-4 space-y-5">
			{#each view.record.entries as entry, i (i)}
				<li class="border-t border-line pt-4 first:border-t-0 first:pt-0">
					<p class="text-xs text-mute"><Moment at={entry.at} /></p>
					<p class="mt-1 leading-snug break-words">{entry.said}</p>
					{#if entry.reason}
						<p class="mt-1 leading-relaxed break-words">Why: {entry.reason}</p>
					{/if}
					{#if entry.answers}
						<ul role="list" aria-label="Answers" class="mt-2 space-y-1 text-sm">
							{#each entry.answers as a, j (j)}
								<li class="break-words {a.answer === 'object' ? 'text-red' : 'text-mute'}">
									{a.sentence}
								</li>
							{/each}
						</ul>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
</section>

<form
	method="POST"
	action="?line={data.lineId}&/reopen"
	class="mt-8 space-y-4"
	use:enhance={() => {
		if (pending) return ({ update }) => update();
		pending = true;
		return async ({ update }) => {
			try {
				await update({ reset: false, refreshAll: true });
			} finally {
				pending = false;
			}
		};
	}}
>
	{#if form?.problem}
		<p role="alert" class={problemBox}>{form.problem}</p>
	{/if}
	<input type="hidden" name="line" value={data.lineId} />
	<input type="hidden" name="seen" value={view.seen} />
	<div>
		<label for="words" class="block font-medium">New words for this line</label>
		<textarea
			id="words"
			name="words"
			rows="4"
			required
			class="mt-1 w-full rounded-xl border border-line bg-paper p-3"
			bind:value={words}></textarea>
	</div>
	<div>
		<label for="reason" class="block font-medium">Why should it change?</label>
		<textarea
			id="reason"
			name="reason"
			rows="3"
			required
			maxlength="500"
			class="mt-1 w-full rounded-xl border border-line bg-paper p-3"
			bind:value={reason}></textarea>
	</div>
	<p class="flex flex-wrap items-center gap-4">
		<button type="submit" disabled={pending} class={solidSm}>Ask to reopen</button>
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a
			class="py-1 text-sm text-mute underline underline-offset-4"
			href="{here}?line={data.lineId}#line-record"
		>
			Back to the line
		</a>
	</p>
</form>
