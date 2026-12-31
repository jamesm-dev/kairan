<script module lang="ts">
	// The public link page takes the Markdown view from here, not from its own file. A page outside this one's
	// circle importing it would split it into a file of its own: one more request for every document opened, and
	// the document page over its script budget (SPECS).
	export { default as MarkdownBody } from '#lib/ui/MarkdownBody.svelte';
</script>

<script lang="ts">
	import { page } from '$app/state';
	import { formatDay, zoneOf } from '#lib/time-zone.ts';
	import type { ShownDocument } from '#lib/server/access/index.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import LookSwitch from '#lib/ui/LookSwitch.svelte';
	import MarkdownBody from '#lib/ui/MarkdownBody.svelte';

	/**
	 * The document's title, counts and text (already made safe by the server's render()). `edit`: where
	 * someone who can change it goes, behind the pencil beside the title. `draft`: where their own
	 * unfinished draft of it waits.
	 */
	let { doc, edit, draft }: { doc: ShownDocument; edit?: string; draft?: string } = $props();

	// The zone comes from a cookie the browser saved, so the server and the browser write the same day.
	const zone = $derived(zoneOf(page.data.timeZone));
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

<div>
	<!-- The page that shows the document resolves both addresses. -->
	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<div class="flex items-start justify-between gap-4">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">{doc.title}</h1>
		{#if edit}
			<!-- In line with the switch below it. Its name shows beside it under a pointer. -->
			<a
				href={edit}
				aria-label="Edit"
				class="group relative -mt-1 -mr-3 inline-flex size-11 flex-none items-center justify-center rounded-full text-mute transition-colors duration-150 hover:bg-soft hover:text-ink sm:mt-1 sm:mr-0 [&>svg]:size-5"
			>
				<Icon name="pencil" />
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-1/2 right-full mr-2 -translate-y-1/2 rounded-lg bg-ink px-3 py-2 text-xs whitespace-nowrap text-paper opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none max-md:hidden"
				>
					Edit
				</span>
			</a>
		{/if}
	</div>
	<div class="mt-3 flex flex-wrap items-center justify-between gap-x-6">
		<p class="py-2 text-mute">
			{plural(doc.steps, 'step', 'steps')}.
			{plural(doc.record.entries, 'entry', 'entries')} in the record{#if doc.record.lastAt}, the
				last on <time datetime={doc.record.lastAt.toISOString()}>
					{formatDay(doc.record.lastAt, zone)}
				</time>{/if}.
			{#if draft}
				<a class="underline underline-offset-4 hover:text-ink" href={draft}>Continue draft</a>
			{/if}
		</p>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
		<!-- On a wide screen it stays under the pencil, also when a long line above pushes it onto a line of its own. -->
		<div class="md:ml-auto"><LookSwitch /></div>
	</div>

	<div class="mt-8">
		{#if doc.markdown.trim() === ''}
			<p>This document has no text yet.</p>
		{:else}
			<MarkdownBody html={doc.html} />
		{/if}
	</div>
</div>
