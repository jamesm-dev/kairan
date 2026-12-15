<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { render } from '#lib/documents/markdown/index.ts';
	import type { LinkTarget } from '#lib/server/editor/index.ts';
	import MarkdownBody from '#lib/ui/MarkdownBody.svelte';
	import { panel } from '#lib/ui/styles.ts';

	/**
	 * The Markdown box and its live preview. From `lg` up they stand side by side; below it a Write /
	 * Preview switch chooses one. Without script only the box shows on a phone, and the form posts what
	 * is in it. The preview is made in the browser by render(), the same function that shows the saved
	 * document, with `[[Title]]` resolved against the documents this person can read.
	 */
	let {
		value = $bindable(),
		links = [],
		id = 'markdown'
	}: { value: string; links?: LinkTarget[]; id?: string } = $props();

	let mounted = $state(false);
	let tab = $state<'write' | 'preview'>('write');
	onMount(() => (mounted = true));

	const byTitle = $derived(new Map(links.map((l) => [l.title.toLowerCase(), l])));
	const html = $derived(
		render(value, {
			resolveLink: (title) => {
				const found = byTitle.get(title.trim().toLowerCase());
				return found
					? { href: resolve('/(app)/documents/[id]', { id: found.id }), title: found.title }
					: null;
			}
		})
	);

	const segment = 'min-h-11 rounded-md px-4 text-sm font-medium transition-colors duration-150';
</script>

<div class="space-y-3">
	{#if mounted}
		<div class="flex lg:hidden">
			<div
				class="inline-flex rounded-lg bg-soft p-0.5 ring-1 ring-line"
				role="group"
				aria-label="View"
			>
				<button
					type="button"
					aria-pressed={tab === 'write'}
					class="{segment} {tab === 'write' ? 'bg-paper text-ink ring-1 ring-line' : 'text-mute'}"
					onclick={() => (tab = 'write')}
				>
					Write
				</button>
				<button
					type="button"
					aria-pressed={tab === 'preview'}
					class="{segment} {tab === 'preview' ? 'bg-paper text-ink ring-1 ring-line' : 'text-mute'}"
					onclick={() => (tab = 'preview')}
				>
					Preview
				</button>
			</div>
		</div>
	{/if}

	<div class="lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
		<div class={tab === 'preview' ? 'max-lg:hidden' : ''}>
			<label class="sr-only" for={id}>Markdown</label>
			<textarea
				{id}
				name="text"
				bind:value
				spellcheck="true"
				class="block min-h-[60vh] w-full resize-y rounded-xl border border-edge bg-panel p-4 font-mono text-sm leading-relaxed"
			></textarea>
		</div>
		<section
			aria-label="Preview"
			class="{panel} min-h-[60vh] p-5 sm:p-6 {mounted && tab === 'preview' ? '' : 'max-lg:hidden'}"
		>
			{#if value.trim() === ''}
				<p class="text-sm text-mute">Nothing to preview yet.</p>
			{:else}
				<MarkdownBody {html} />
			{/if}
		</section>
	</div>
</div>
