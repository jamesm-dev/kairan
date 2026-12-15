<script lang="ts">
	import { resolve } from '$app/paths';
	import Day from '#lib/ui/Day.svelte';
	import type { DocumentListing } from '#lib/server/documents/read.ts';

	let { documents }: { documents: DocumentListing[] } = $props();
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

{#if documents.length === 0}
	<p class="text-mute">
		No documents yet. Documents you can read will appear here once your team has some.
	</p>
{:else}
	<ul role="list" class="divide-y divide-line border-y border-line">
		{#each documents as doc (doc.id)}
			<li>
				<a
					class="block py-3 transition-colors duration-150 hover:bg-soft"
					href={resolve('/(app)/documents/[id]', { id: doc.id })}
				>
					<span class="block font-semibold">
						{doc.title}
					</span>
					<span class="block text-sm text-mute">
						{plural(doc.steps, 'step', 'steps')}{#if doc.lastAt}, last entry on <Day
								at={doc.lastAt}
							/>{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
