<script lang="ts">
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Documents · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Documents</h1>
	<DocumentList documents={data.documents} />
</div>
