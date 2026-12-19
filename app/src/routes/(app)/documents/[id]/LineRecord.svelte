<script lang="ts">
	import { resolve } from '$app/paths';
	import { page as shown } from '$app/state';
	import type { LineRecord } from '#lib/server/documents/line.ts';
	import Moment from '#lib/ui/Moment.svelte';

	/**
	 * Why one line says what it says: every change to it, oldest first, in sentences (TSK-B808FA). The
	 * sentences are written by the server, which knows who the reader may see by name.
	 */
	let { record, lineId, documentId }: { record: LineRecord; lineId: string; documentId: string } =
		$props();

	const here = $derived(resolve('/(app)/documents/[id]', { id: documentId }));
	// Only readers who can edit are offered it; the server asks again on the Reopen page itself.
	const held = $derived(
		shown.data.page as { permissions?: string[]; document?: { archivedAt?: unknown } }
	);
	const canReopen = $derived(
		record.words !== null &&
			(held?.permissions ?? []).includes('doc:edit') &&
			!held?.document?.archivedAt
	);
	const reopen = $derived(
		`${resolve('/(app)/documents/[id]/reopen', { id: documentId })}?line=${lineId}`
	);
	const page = (from: number) =>
		`${here}?line=${lineId}${from > 0 ? `&from=${from}` : ''}#line-record`;
</script>

<section
	id="line-record"
	aria-labelledby="line-record-heading"
	class="mt-10 scroll-mt-4 rounded-2xl border border-line p-4 sm:p-6"
>
	<div class="flex items-start justify-between gap-4">
		<h2 id="line-record-heading" class="font-sans text-base font-semibold">Why it says this</h2>
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a
			class="py-1 text-sm text-mute underline underline-offset-4 hover:text-ink"
			href="{here}#line-{lineId}"
		>
			Close
		</a>
	</div>
	{#if record.words}
		<p class="mt-3 border-l-2 border-line pl-3 break-words whitespace-pre-line text-mute">
			{record.words}
		</p>
	{:else}
		<p class="mt-3 text-mute">This line is no longer in the document.</p>
	{/if}

	{#if canReopen}
		<p class="mt-3">
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a class="text-sm underline underline-offset-4" href={reopen}>Ask to reopen</a>
		</p>
	{/if}

	{#if record.entries.length === 0}
		<p class="mt-4">Nothing has been recorded about this line.</p>
	{:else}
		<p class="mt-4 text-sm text-mute">
			{record.total === 1 ? '1 entry' : `${record.total} entries`}, the oldest first.
		</p>
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		{#if record.earlier !== null}
			<p class="mt-3">
				<a class="text-sm underline underline-offset-4" href={page(record.earlier)}>
					Earlier entries
				</a>
			</p>
		{/if}
		<ol role="list" aria-label="This line, oldest first" class="mt-4 space-y-5">
			{#each record.entries as entry, i (i)}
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
		{#if record.later !== null}
			<p class="mt-4">
				<a class="text-sm underline underline-offset-4" href={page(record.later)}>
					Later entries
				</a>
			</p>
		{/if}
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{/if}
</section>
