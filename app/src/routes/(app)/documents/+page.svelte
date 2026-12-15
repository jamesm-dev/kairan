<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import DownloadSheet from '#lib/ui/DownloadSheet.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { solidLg } from '#lib/ui/styles.ts';
	import type { DocumentListing } from '#lib/server/documents/read.ts';
	import type { PageProps } from './$types';

	/**
	 * Every document the person can read. The search narrows the list as it is typed; without script it
	 * is a form whose answer comes back already narrowed. Each row can be downloaded.
	 */
	let { data }: PageProps = $props();
	let query = $derived(data.query);
	const words = $derived(query.trim().toLowerCase());
	const shown = $derived(
		words === ''
			? data.documents
			: data.documents.filter((d) => d.title.toLowerCase().includes(words))
	);
	let chosen = $state<{ id: string; title: string } | null>(null);
	const choose = (doc: DocumentListing) => (chosen = { id: doc.id, title: doc.title });
	let mounted = $state(false);
	onMount(() => (mounted = true));
	const SHEET = 'download-sheet';
</script>

<svelte:head>
	<title>Documents · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-8">
	<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Documents</h1>
		{#if data.places.team || data.places.departments.length > 0}
			<a class={solidLg} href={resolve('/(app)/documents/new')}>
				<Icon name="plus" />New document
			</a>
		{/if}
	</div>

	{#if data.documents.length > 0}
		<form method="GET" role="search" class="relative" onsubmit={(e) => e.preventDefault()}>
			<label class="sr-only" for="document-search">Search documents</label>
			<span
				aria-hidden="true"
				class="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-mute [&_svg]:size-5"
			>
				<Icon name="search" />
			</span>
			<input
				id="document-search"
				name="q"
				type="search"
				bind:value={query}
				placeholder="Search documents"
				autocomplete="off"
				class="block min-h-12 w-full rounded-full bg-soft pr-5 pl-12 text-[0.9375rem] transition-shadow duration-150 placeholder:text-mute focus-visible:bg-panel focus-visible:ring-2 focus-visible:ring-line focus-visible:outline-none"
			/>
		</form>
	{/if}

	{#if data.documents.length > 0 && shown.length === 0}
		<p class="py-6 text-center text-mute" role="status">
			No document is called “{query.trim()}”.
		</p>
	{:else}
		<DocumentList documents={shown} download={mounted ? choose : undefined} sheet={SHEET} />
	{/if}
</div>

<DownloadSheet id={SHEET} doc={chosen} />
