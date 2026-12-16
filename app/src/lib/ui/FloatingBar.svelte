<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * The buttons of a page where a document is written: what helps on the left (`left`), what leaves or
	 * saves on the right (`right`). It floats above the text while that scrolls, and at the end settles
	 * under the editor. It reaches past the editor by exactly its padding, so the buttons line up with the
	 * editor's edges. Put it last inside the form. `above` is why it was not saved: in the bar, so it is
	 * in sight wherever the page is scrolled to.
	 */
	let { above, left, right }: { above?: Snippet; left: Snippet; right: Snippet } = $props();

	// Its height, for what floats above it (the round activity button): a refusal makes it taller.
	let height = $state(0);
	$effect(() => {
		const page = document.documentElement;
		if (height) page.style.setProperty('--floating-bar', `${height}px`);
		return () => page.style.removeProperty('--floating-bar');
	});
</script>

<div
	bind:offsetHeight={height}
	class="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-10 -mx-3 mt-8 space-y-3 rounded-2xl bg-panel/90 px-3 py-3 shadow-pop ring-1 ring-line backdrop-blur-md sm:-mx-5 sm:px-5 sm:py-4"
>
	{@render above?.()}
	<div class="flex items-center justify-between gap-3">
		<div class="flex min-w-0 items-center gap-3">{@render left()}</div>
		<div class="flex items-center gap-1.5">{@render right()}</div>
	</div>
</div>
