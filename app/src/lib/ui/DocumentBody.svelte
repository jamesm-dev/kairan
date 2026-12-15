<script lang="ts">
	import { onMount } from 'svelte';
	import type { ShownDocument } from '#lib/server/access/index.ts';
	import LookSwitch from '#lib/ui/LookSwitch.svelte';
	import MarkdownBody from '#lib/ui/MarkdownBody.svelte';

	/** The document's title, counts and text (already made safe by the server's render()). */
	let { doc }: { doc: ShownDocument } = $props();

	// The server does not know the reader's time zone, so it writes the date in UTC. The browser then
	// corrects it, which can move it by a day.
	let timeZone = $state<string | undefined>('UTC');
	onMount(() => (timeZone = undefined));
	const day = $derived(new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone }));
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

<div>
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">{doc.title}</h1>
	<div class="mt-3 flex flex-wrap items-center justify-between gap-x-6">
		<p class="py-2 text-mute">
			{plural(doc.steps, 'step', 'steps')}.
			{plural(doc.record.entries, 'entry', 'entries')} in the record{#if doc.record.lastAt}, the
				last on <time datetime={doc.record.lastAt.toISOString()}>
					{day.format(doc.record.lastAt)}
				</time>{/if}.
		</p>
		<LookSwitch />
	</div>

	<div class="mt-8">
		{#if doc.markdown.trim() === ''}
			<p>This document has no text yet.</p>
		{:else}
			<MarkdownBody html={doc.html} />
		{/if}
	</div>
</div>
