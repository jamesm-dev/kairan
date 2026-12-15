<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { solidLg } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Documents · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Documents</h1>
		{#if data.places.team || data.places.departments.length > 0}
			<a class={solidLg} href={resolve('/(app)/documents/new')}>
				<Icon name="plus" />New document
			</a>
		{/if}
	</div>
	<DocumentList documents={data.documents} />
</div>
