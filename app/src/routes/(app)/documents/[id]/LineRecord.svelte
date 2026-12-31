<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page as shown } from '$app/state';
	import type { LineRecord } from '#lib/server/documents/line.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Moment from '#lib/ui/Moment.svelte';

	/**
	 * Why one line says what it says: every change to it, oldest first, in sentences (TSK-B808FA). The
	 * sentences are written by the server, which knows who the reader may see by name.
	 *
	 * A side peek beside the text, like the activity panel: at the right edge from md up, as wide as the
	 * activity panel and widened the same way, the two sharing one width; a sheet from the bottom on a phone
	 * (`.peek` in app.css). It is not a popover but is there whenever the address asks for
	 * it (`?line=`), so it shows without script; Close is a link, and with script Escape does the same.
	 * `edge` is its WidthHandle, given by the page: the handle's script then comes once, with the page that
	 * the activity panel is on, and not again as a file of its own (the page's 80 KB budget).
	 */
	let {
		record,
		lineId,
		documentId,
		edge
	}: {
		record: LineRecord;
		lineId: string;
		documentId: string;
		edge: Snippet<[HTMLElement | undefined]>;
	} = $props();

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
	const close = $derived(`${here}#line-${lineId}`);

	// Opened, the keyboard is in it, without the page jumping: the text stays where it was. On the next
	// turn, after SvelteKit has put the focus back at the start of the page it navigated to.
	let peek: HTMLElement | undefined = $state();
	onMount(() => {
		const later = setTimeout(() => peek?.focus({ preventScroll: true }));
		return () => clearTimeout(later);
	});
	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		// An open popover (the activity drawer, a sheet) closes first, on its own.
		if (document.querySelector(':popover-open')) return;
		event.preventDefault();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- `here` comes from resolve()
		void goto(close, { reset: false });
	}
</script>

<svelte:window onkeydown={escape} />

<section
	id="line-record"
	aria-labelledby="line-record-heading"
	tabindex="-1"
	bind:this={peek}
	class="peek outline-none"
>
	{@render edge(peek)}
	<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
		<h2 id="line-record-heading" class="font-sans text-base font-semibold">Why it says this</h2>
		<!-- `close` comes from resolve(). -->
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<a
			href={close}
			aria-label="Close"
			title="Close"
			data-sveltekit-reset="false"
			class="relative -mr-2 inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[''] hover:bg-soft hover:text-ink [&_svg]:size-5"
		>
			<Icon name="close" />
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</div>
	<div class="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-10">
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
	</div>
</section>
