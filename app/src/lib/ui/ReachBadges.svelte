<script lang="ts">
	import Avatar from '#lib/ui/Avatar.svelte';
	import type { Badge } from '#lib/ui/reach-badges.ts';

	/**
	 * Who can see a document, as overlapping badges in its bar, each with a card on hover: seven at most
	 * (three where the bar is narrow, as on a phone), then one more circle counting the rest. The same on
	 * a document and on a new one, so what the creator picks is what the document then shows. Goes inside
	 * a DocumentBar, whose width decides.
	 */
	let { everyone }: { everyone: Badge[] } = $props();

	const MOST = 7;
	const MOST_IF_NARROW = 3;
	const shown = $derived(everyone.slice(0, MOST));
	// The rest, by name, on the count's card: a few names, then how many more.
	const restOf = (rest: Badge[], key: string): Badge => ({
		key,
		name: `${rest.length} more`,
		kind: 'person',
		lines: [
			...rest.slice(0, 5).map((b) => b.name),
			...(rest.length > 5 ? [`and ${rest.length - 5} more`] : [])
		]
	});
	const rest = $derived(everyone.slice(MOST));
	const restIfNarrow = $derived(everyone.slice(MOST_IF_NARROW));
</script>

{#snippet badge(item: Badge, count?: number, only = '')}
	<span class="group relative {only}">
		{#if count}
			<span
				class="inline-flex size-8 items-center justify-center rounded-full bg-soft text-xs font-semibold text-mute ring-2 ring-paper"
			>
				+{count}
			</span>
		{:else}
			<Avatar name={item.name} kind={item.kind} stacked />
		{/if}
		<!-- A card on hover. Decoration: the drawer says the same in words. -->
		<span
			aria-hidden="true"
			class="pointer-events-none absolute top-full right-0 z-40 mt-2 w-max max-w-64 translate-y-1 rounded-lg bg-ink px-3.5 py-2.5 text-left text-xs leading-relaxed text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100"
		>
			<span class="block font-semibold">{item.name}</span>
			{#each item.lines as line, i (i)}<span class="block opacity-75">{line}</span>{/each}
		</span>
	</span>
{/snippet}

<span class="flex items-center [&>*+*]:-ml-1.5">
	{#each shown as item, i (item.key)}{@render badge(
			item,
			0,
			i < MOST_IF_NARROW ? '' : '@max-xl/bar:hidden'
		)}{/each}
	{#if restIfNarrow.length > 0}
		{@render badge(restOf(restIfNarrow, 'rest-narrow'), restIfNarrow.length, '@xl/bar:hidden')}
	{/if}
	{#if rest.length > 0}
		{@render badge(restOf(rest, 'rest'), rest.length, '@max-xl/bar:hidden')}
	{/if}
</span>
