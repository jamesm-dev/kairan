<script lang="ts">
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.document.title} · Kairan</title>
</svelte:head>

<!-- Under the public header, no sidebar: the same column the app's pages use. -->
<div class="mx-auto w-full max-w-4xl px-5 pt-[clamp(2rem,6vw,4rem)] pb-20 sm:px-8">
	<DocumentBody doc={data.document} />
</div>
