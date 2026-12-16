<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import Icon from '#lib/ui/Icon.svelte';

	/**
	 * A small window over the page with a title and a close button, for one form: a sheet from the bottom
	 * on a phone, in the middle from `sm` up (app.css). Opened by any button whose `popovertarget` is `id`,
	 * so it opens, and closes on Escape or a click outside, without script. `reopen` opens it once script
	 * runs: for an answer that came back to a form sent before the page's scripts were in.
	 */
	let {
		id,
		title,
		line,
		reopen = false,
		sheet = $bindable(),
		children
	}: {
		id: string;
		title: string;
		line?: string;
		reopen?: boolean;
		sheet?: HTMLElement;
		children: Snippet;
	} = $props();

	onMount(() => {
		if (reopen) sheet?.showPopover();
	});
</script>

<div popover {id} role="dialog" class="sheet" aria-labelledby="{id}-heading" bind:this={sheet}>
	<div class="flex flex-none items-start justify-between gap-4 px-6 pt-6 pb-2">
		<div class="min-w-0">
			<h2 id="{id}-heading" class="font-sans text-lg font-semibold">{title}</h2>
			{#if line}<p class="mt-0.5 text-sm text-mute">{line}</p>{/if}
		</div>
		<button
			type="button"
			popovertarget={id}
			popovertargetaction="hide"
			aria-label="Close"
			class="relative -mt-1 -mr-2 inline-flex size-10 items-center justify-center rounded-full text-mute transition-colors duration-150 hover:bg-soft hover:text-ink [&_svg]:size-5"
		>
			<Icon name="close" />
		</button>
	</div>
	{@render children()}
</div>
