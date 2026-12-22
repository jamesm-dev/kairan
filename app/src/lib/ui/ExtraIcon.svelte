<script lang="ts">
	import type { ExtraIconName } from '#lib/ui/extra-icons.ts';

	/** Drawn like `Icon.svelte`'s icons: see `extra-icons.ts` for why these live apart. */
	let { name }: { name: ExtraIconName } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.75"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	class="block size-6 flex-none"
>
	{#if name === 'bell'}
		<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z" />
		<path d="M10 18.5a2 2 0 0 0 4 0" />
	{:else if name === 'clock'}
		<circle cx="12" cy="12" r="8.5" />
		<path d="M12 7.5V12l3 2" />
	{:else if name === 'mail'}
		<rect x="3.5" y="5.5" width="17" height="13" rx="2" />
		<path d="M4 7l8 6 8-6" />
	{:else}
		<path d="M5 12.5l4.5 4.5L19 7.5" />
	{/if}
</svg>
