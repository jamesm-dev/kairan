<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import FloatingBar from '#lib/ui/FloatingBar.svelte';
	import TitleField from '#lib/ui/TitleField.svelte';
	import { buttonLg, ghostLg, problemBox, solidLg } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { LinkTarget } from '#lib/documents/markdown/index.ts';

	/**
	 * A new document for an account in no team (ADR-0044, TSK-E287C9): a title and Markdown, and nothing about who
	 * will see it, because only its owner does. Anyone else can read it only through a public link, which is made
	 * on the document's own page. It keeps no draft of its own: Create is the one save.
	 */
	let {
		links,
		refused
	}: {
		links: LinkTarget[];
		/** What the server sent back when it did not create the document. */
		refused: { problem: string; title: string; text: string } | null;
	} = $props();

	const { submit: once, ...busy } = oneAtATime();
	let title = $derived(refused?.title ?? '');
	let text = $derived(refused?.text ?? '');
	let preview = $state(false);
	let mounted = $state(false);
	onMount(() => (mounted = true));
</script>

<form method="POST" action="?/create" use:enhance={once}>
	<DocumentBar current="New document">
		<p class="text-sm text-mute">Only you can read this.</p>
	</DocumentBar>

	<TitleField bind:value={title} />
	<p class="mt-3 py-2 text-mute">
		Write in Markdown. Type <code class="font-mono text-sm">[[</code> to link to another of your documents.
	</p>

	<div class="mt-6">
		<EditorPane bind:value={text} {links} single bind:preview />
	</div>

	<FloatingBar>
		{#snippet above()}
			{#if refused?.problem}
				<p role="alert" class={problemBox}>{refused.problem}</p>
			{/if}
		{/snippet}
		{#snippet left()}
			{#if mounted}
				<button type="button" class={buttonLg} onclick={() => (preview = !preview)}>
					{preview ? 'Write' : 'Preview'}
				</button>
			{/if}
		{/snippet}
		{#snippet right()}
			<a class={ghostLg} href={resolve('/(app)/documents')}>Close</a>
			<button type="submit" disabled={busy.pending} class={solidLg}>
				<span>Create <span class="max-sm:sr-only">document</span></span>
			</button>
		{/snippet}
	</FloatingBar>
</form>
