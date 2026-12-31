<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import Icon from '#lib/ui/Icon.svelte';

	/**
	 * The bar above a document, and above a new one: where it is on the left, who can see it (and what
	 * can be done) on the right. It stays at the top while the page scrolls under it: below the phone's
	 * top bar (53px), at the very top from `md` up. The negative margins pull it out to the edges of the
	 * page's padding.
	 *
	 * What it has room for goes by its own width, not the window's (`@max-xl/bar:` below and in what is
	 * put inside it): with the activity panel widened beside it, a laptop's bar is as narrow as a phone's.
	 */
	let { current, children }: { current: string; children?: Snippet } = $props();
</script>

<div
	class="@container/bar sticky top-[53px] z-10 -mx-5 -mt-[clamp(1rem,4vw,2.5rem)] mb-[clamp(1.5rem,4vw,2.5rem)] flex min-h-14 items-center justify-between gap-3 border-b border-line bg-paper/85 px-5 py-1.5 backdrop-blur-md sm:-mx-8 sm:px-8 md:top-0"
>
	<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-2 text-sm">
		<!-- A narrow bar leaves the title to the heading below, and keeps its room for who can see it. On a
		     phone the way back is an arrow: with Edit and Share beside the badges, the word does not fit. -->
		<a
			class="relative flex-none text-mute before:absolute before:-inset-3 hover:text-ink @max-sm/bar:before:content-[''] [&_svg]:size-5"
			href={resolve('/(app)/documents')}
		>
			<span class="@sm/bar:hidden"><Icon name="chevron-left" /></span>
			<span class="@max-sm/bar:sr-only">Documents</span>
		</a>
		<span aria-hidden="true" class="flex-none text-mute @max-xl/bar:hidden">/</span>
		<!-- A long title is cut short here, on one line; the pointer shows it whole. -->
		<span aria-current="page" title={current} class="truncate font-medium @max-xl/bar:hidden">
			{current}
		</span>
	</nav>
	<div class="flex flex-none items-center gap-2">{@render children?.()}</div>
</div>
