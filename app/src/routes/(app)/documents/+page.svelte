<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Day from '#lib/ui/Day.svelte';
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import DownloadSheet from '#lib/ui/DownloadSheet.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import ImportSheet from '#lib/ui/ImportSheet.svelte';
	import { problemBox, solidLg } from '#lib/ui/styles.ts';
	import VaultSheet from '#lib/ui/VaultSheet.svelte';
	import type { DocumentListing } from '#lib/server/documents/read.ts';
	import type { PageProps } from './$types';

	/**
	 * Every document the person can read. The search narrows the list as it is typed; without script it
	 * is a form whose answer comes back already narrowed. Each row can be downloaded. Beside "New
	 * document", a file can be imported as a draft (ADR-0017); the person's own drafts wait above the
	 * list, to continue or discard.
	 */
	let { data, form }: PageProps = $props();
	const canCreate = $derived(data.canCreate);
	const importProblem = $derived(form && 'importProblem' in form ? form.importProblem : null);
	const imported = $derived(form && 'imported' in form ? form.imported : null);
	const draftProblem = $derived(form && 'draftProblem' in form ? form.draftProblem : null);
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
	const IMPORT = 'import-sheet';
	const VAULT = 'vault-sheet';
	// Discarding deletes words someone typed: it asks first, once there is script to ask with.
	const confirmDiscard = (title: string) => (e: SubmitEvent) => {
		if (!confirm(`Discard “${title || 'Untitled'}”? Its text is deleted.`)) e.preventDefault();
	};
</script>

<svelte:head>
	<title>Documents · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-8">
	<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Documents</h1>
		{#if canCreate}
			<div class="flex items-center gap-2">
				<a class={solidLg} href={resolve('/(app)/documents/new')}>
					<Icon name="plus" />New document
				</a>
				<span class="group relative inline-flex">
					<button
						type="button"
						popovertarget={IMPORT}
						class="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-soft px-4 text-base font-semibold transition-colors duration-150 hover:bg-hi md:size-11 md:px-0 [&_svg]:size-5"
					>
						<Icon name="upload" /><span class="md:sr-only">Import</span>
					</button>
					<!-- What it does, from a laptop up; on a phone the button says it. -->
					<span
						aria-hidden="true"
						class="pointer-events-none absolute top-full right-0 z-40 mt-2 w-max max-w-64 translate-y-1 rounded-lg bg-ink px-3 py-2 text-xs leading-relaxed text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 motion-reduce:transition-none max-md:hidden"
					>
						Import a file as a new draft
					</span>
				</span>
			</div>
		{/if}
	</div>

	{#if importProblem && !mounted}
		<p role="alert" class={problemBox}>{importProblem}</p>
	{/if}

	{#if data.drafts.length > 0}
		<section class="space-y-3" aria-labelledby="drafts-heading">
			<h2 id="drafts-heading" class="font-sans text-base font-semibold">Your drafts</h2>
			<p class="text-sm text-mute">Only you can see these until you create them.</p>
			{#if draftProblem}
				<p role="alert" class={problemBox}>{draftProblem}</p>
			{/if}
			<ul role="list" class="-mx-3 space-y-1 sm:-mx-4">
				{#each data.drafts as draft (draft.id)}
					<li
						class="group flex items-center gap-1 rounded-2xl transition-colors duration-150 hover:bg-soft"
					>
						<!-- resolve() plus the draft's id -->
						<!-- eslint-disable svelte/no-navigation-without-resolve -->
						<a
							class="flex min-w-0 flex-1 items-center gap-4 rounded-2xl py-3.5 pl-3 sm:pl-4"
							href={`${resolve('/(app)/documents/new')}?draft=${draft.id}`}
						>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
							<span
								aria-hidden="true"
								class="inline-flex size-11 flex-none items-center justify-center rounded-xl border-[1.5px] border-dashed border-line text-mute transition-colors duration-150 group-hover:border-mute [&_svg]:size-5"
							>
								<Icon name={draft.imported ? 'upload' : 'document'} />
							</span>
							<span class="min-w-0">
								<span class="block truncate text-[1.0625rem] font-semibold">
									{draft.title || 'Untitled'}
								</span>
								<span class="mt-0.5 block truncate text-sm text-mute">
									{draft.imported ? 'Imported draft' : 'Draft'} · saved <Day at={draft.savedAt} />
								</span>
							</span>
						</a>
						<form
							method="POST"
							action="?/discard"
							use:enhance
							onsubmit={confirmDiscard(draft.title)}
							class="mr-2 flex sm:mr-3"
						>
							<input type="hidden" name="draft" value={draft.id} />
							<button
								type="submit"
								aria-label="Discard {draft.title || 'Untitled'}"
								class="relative inline-flex size-10 flex-none items-center justify-center rounded-full text-mute transition-colors duration-150 before:absolute before:-inset-0.5 before:content-[''] hover:bg-panel hover:text-red [&_svg]:size-5"
							>
								<Icon name="close" />
							</button>
						</form>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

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

	{#if data.canArchive || (data.vault && data.documents.length > 0)}
		<p class="flex flex-wrap gap-x-6 gap-y-2 text-sm">
			{#if data.canArchive}
				<a class="text-mute underline hover:text-ink" href={resolve('/(app)/documents/archived')}>
					Archived
				</a>
			{/if}
			{#if data.vault && data.documents.length > 0}
				<button type="button" popovertarget={VAULT} class="text-mute underline hover:text-ink">
					Download as an Obsidian vault
				</button>
			{/if}
		</p>
	{/if}

	{#if imported}
		<div role="status" class="space-y-1.5 rounded-xl bg-soft px-4 py-3 text-sm leading-relaxed">
			<p class="font-semibold">
				Imported as
				<a class="underline" href={resolve('/(app)/documents/[id]', { id: imported.id })}>
					{imported.title}
				</a>. Check it:
			</p>
			{#if imported.notes.length > 0}
				<ul class="list-disc space-y-1 pl-5 text-mute">
					{#each imported.notes as note, i (i)}
						<li>{note}</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}

	{#if !data.solo}
		{#if data.documents.length > 0 && shown.length === 0}
			<p class="py-6 text-center text-mute" role="status">
				No document is called “{query.trim()}”.
			</p>
		{:else}
			<DocumentList documents={shown} download={mounted ? choose : undefined} sheet={SHEET} />
		{/if}
	{/if}

	<!-- Their own solo documents (ADR-0044): only they read them, and a team never sees them. -->
	{#if data.own.length > 0 || data.solo}
		<section class="space-y-3" aria-labelledby="own-heading">
			<h2 id="own-heading" class="font-sans text-base font-semibold">Your own documents</h2>
			<p class="text-sm text-mute">Only you can read these.</p>
			{#if data.own.length === 0}
				<p class="text-mute">No documents yet. Create one to begin.</p>
			{:else}
				<DocumentList documents={data.own} download={mounted ? choose : undefined} sheet={SHEET} />
			{/if}
		</section>
	{/if}
</div>

<DownloadSheet id={SHEET} doc={chosen} />
{#if data.vault}
	<VaultSheet id={VAULT} vault={data.vault} />
{/if}
{#if canCreate}
	<ImportSheet id={IMPORT} importing={data.importing} problem={importProblem ?? null} />
{/if}
