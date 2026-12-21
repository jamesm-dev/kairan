<script lang="ts">
	// Through the document view, which keeps it in the document page's own file (see DocumentBody.svelte).
	import { MarkdownBody } from '#lib/ui/DocumentBody.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.document.title} · Kairan</title>
	<meta name="robots" content="noindex, nofollow" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<!-- The same column as the public example: the title and the official text, nothing from the record. -->
<div class="mx-auto w-full max-w-4xl px-5 pt-[clamp(2rem,6vw,4rem)] pb-20 sm:px-8">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">{data.document.title}</h1>
	<div class="mt-8">
		<MarkdownBody html={data.document.html} />
	</div>
	<p class="mt-12 border-t border-line pt-4 text-sm text-mute">Shared from Kairan, read-only.</p>
</div>
