<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';

	/**
	 * The sticky bar above the editor and the review, like the document page's: where this is on the left,
	 * the actions on the right. `current` is the last crumb; `editLink` adds a link to the editor before it.
	 */
	let {
		id,
		title,
		editLink = false,
		current,
		actions
	}: {
		id: string;
		title: string;
		editLink?: boolean;
		current: string;
		actions?: Snippet;
	} = $props();
</script>

<div
	class="sticky top-[53px] z-10 -mx-5 -mt-[clamp(1rem,4vw,2.5rem)] mb-[clamp(1.5rem,4vw,2.5rem)] flex min-h-14 items-center justify-between gap-3 border-b border-line bg-paper/85 px-5 py-1.5 backdrop-blur-md sm:-mx-8 sm:px-8 md:top-0"
>
	<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-2 text-sm">
		<a
			class="hidden flex-none text-mute hover:text-ink sm:inline"
			href={resolve('/(app)/documents')}
		>
			Documents
		</a>
		<span aria-hidden="true" class="hidden flex-none text-mute sm:inline">/</span>
		<!-- A long title is cut short here, on one line; the pointer shows it whole. -->
		<a
			class="truncate text-mute hover:text-ink"
			{title}
			href={resolve('/(app)/documents/[id]', { id })}
		>
			{title}
		</a>
		{#if editLink}
			<span aria-hidden="true" class="flex-none text-mute">/</span>
			<a
				class="flex-none text-mute hover:text-ink"
				href={resolve('/(app)/documents/[id]/edit', { id })}
			>
				Edit
			</a>
		{/if}
		<span aria-hidden="true" class="flex-none text-mute">/</span>
		<span aria-current="page" class="flex-none font-medium">{current}</span>
	</nav>
	{#if actions}
		<div class="flex flex-none items-center gap-2">{@render actions()}</div>
	{/if}
</div>
