<script lang="ts">
	import { resolve } from '$app/paths';
	import type { DocumentPending } from '#lib/server/rounds/pending.ts';
	import { badge } from '#lib/ui/styles.ts';

	/**
	 * The lines of a document that are not settled (TSK-C70989): every reader sees, under the text, each
	 * clash the checker found that is still open, with both versions in full. The official text above is
	 * not touched by it. Plain text only: what a person or the checker wrote is never read as markup.
	 */
	let { pending, documentId }: { pending: DocumentPending; documentId: string } = $props();

	const open = $derived(
		pending.clashes.flatMap((c) =>
			c.found && (c.found.outcome === 'waiting' || c.found.outcome === 'stuck')
				? [{ id: c.id, found: c.found }]
				: []
		)
	);
	// Some may be left out of the list Conflicts shows; they are there, as they are settled.
	const more = $derived(pending.clashCount > pending.clashes.length);

	// Marked in place too (ADR-0032 rule 10): a small tag at each step the clash names, linking to the list
	// below. The document's text is made on the server and has each block's id in `data-line`; the tag is
	// added here, once the page runs, and the list below says the same without script.
	const TAG =
		'ml-2 inline-block rounded-md bg-soft px-1.5 py-0.5 align-middle font-sans text-xs font-medium text-warn no-underline hover:text-ink';
	$effect(() => {
		const ids = new Set(open.flatMap((c) => c.found.unresolved.map((u) => u.sectionId)));
		const added: HTMLElement[] = [];
		for (const id of ids) {
			for (const block of document.querySelectorAll(`:not(a)[data-line="${CSS.escape(id)}"]`)) {
				const tag = document.createElement('a');
				tag.className = TAG;
				tag.href = '#unresolved-heading';
				tag.textContent = 'Not settled yet';
				block.append(tag);
				added.push(tag);
			}
		}
		return () => added.forEach((tag) => tag.remove());
	});
</script>

{#if open.length > 0}
	<section aria-labelledby="unresolved-heading" class="mt-10 space-y-4">
		<h2 id="unresolved-heading" class="font-sans text-base font-semibold">Lines not settled yet</h2>
		<p class="text-sm leading-relaxed text-mute">
			The clash checker found lines here that may say different things. Until people settle them,
			both versions are shown.
			<a
				class="underline underline-offset-4"
				href={resolve('/(app)/documents/[id]/activity', { id: documentId })}
			>
				Open the conflicts
			</a>
		</p>
		<ul role="list" aria-label="Lines not settled yet" class="space-y-4">
			{#each open as clash (clash.id)}
				<li class="space-y-2 rounded-lg border border-line px-4 py-3" data-unresolved={clash.id}>
					{#if clash.found.practice}<span class={badge}>practice</span>{/if}
					<p class="text-xs font-medium text-mute">
						{clash.found.line && !clash.found.bothOfficial
							? 'The official line says'
							: 'One version says'}
					</p>
					<p class="text-sm leading-relaxed break-words whitespace-pre-line">
						{clash.found.other.words}
					</p>
					<p class="text-xs font-medium text-mute">
						{clash.found.line && !clash.found.bothOfficial
							? 'A change says'
							: 'The other version says'}
					</p>
					<p class="text-sm leading-relaxed break-words whitespace-pre-line">
						{clash.found.change.words}
					</p>
				</li>
			{/each}
		</ul>
		{#if more}
			<p class="text-sm text-mute">More clashes are listed in the document's activity.</p>
		{/if}
	</section>
{/if}
