<script lang="ts">
	import { resolve } from '$app/paths';
	import Day from '#lib/ui/Day.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { DocumentListing } from '#lib/server/documents/read.ts';

	/**
	 * Documents as calm rows: a soft tile, the title, and one quiet line about it. No rules between
	 * rows; the row the pointer is on lifts onto a soft panel. With `download`, each row ends in a
	 * download button that opens the sheet named by `sheet` (DownloadSheet), after telling it which
	 * document.
	 */
	let {
		documents,
		download,
		sheet
	}: {
		documents: DocumentListing[];
		download?: (doc: DocumentListing) => void;
		sheet?: string;
	} = $props();
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

{#if documents.length === 0}
	<p class="text-mute">
		No documents yet. Documents you can read will appear here once your team has some.
	</p>
{:else}
	<ul role="list" class="-mx-3 space-y-1 sm:-mx-4">
		{#each documents as doc (doc.id)}
			<li
				class="group flex items-center gap-1 rounded-2xl transition-colors duration-150 hover:bg-soft"
			>
				<a
					class="flex min-w-0 flex-1 items-center gap-4 rounded-2xl py-3.5 pl-3 sm:pl-4"
					href={resolve('/(app)/documents/[id]', { id: doc.id })}
				>
					<span
						aria-hidden="true"
						class="inline-flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-mute transition-colors duration-150 group-hover:bg-panel [&_svg]:size-5"
					>
						<Icon name="document" />
					</span>
					<span class="min-w-0">
						<span class="block truncate text-[1.0625rem] font-semibold">{doc.title}</span>
						<span class="mt-0.5 block truncate text-sm text-mute">
							{plural(doc.steps, 'step', 'steps') +
								(doc.lastAt ? ' · updated ' : '')}{#if doc.lastAt}<Day at={doc.lastAt} />{/if}
						</span>
					</span>
				</a>
				{#if download && sheet}
					<button
						type="button"
						popovertarget={sheet}
						onclick={() => download(doc)}
						aria-label="Download {doc.title}"
						class="relative mr-2 inline-flex size-10 flex-none items-center justify-center rounded-full text-mute transition-colors duration-150 before:absolute before:-inset-0.5 before:content-[''] hover:bg-panel hover:text-ink sm:mr-3 [&_svg]:size-5"
					>
						<Icon name="download" />
					</button>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
