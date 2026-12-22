<script lang="ts">
	import type { Snippet } from 'svelte';
	import ExtraIcon from '#lib/ui/ExtraIcon.svelte';
	import { isExtraIcon, type ExtraIconName } from '#lib/ui/extra-icons.ts';
	import Icon, { type IconName } from '#lib/ui/Icon.svelte';

	/**
	 * One calm row, like a document in its list: a soft tile, a title and a quiet line under it, with no
	 * outline and no rules between rows. With `href` the whole row is a link and lifts onto a soft panel
	 * under the pointer. Without it, `action` can end the row with a button. `danger` tints the tile red,
	 * for a row that cannot be undone.
	 */
	let {
		// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- typed below; the linter cannot read a type out of a .svelte file
		icon,
		title,
		href,
		children,
		action,
		danger = false
	}: {
		// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- IconName comes from a .svelte file, which the linter cannot read
		icon: IconName | ExtraIconName;
		title: string;
		href?: string;
		children?: Snippet;
		action?: Snippet;
		danger?: boolean;
	} = $props();
</script>

{#snippet content()}
	<span
		aria-hidden="true"
		class="inline-flex size-11 flex-none items-center justify-center rounded-xl transition-colors duration-150 [&_svg]:size-5 {danger
			? 'bg-red/10 text-red'
			: 'bg-soft text-mute group-hover:bg-panel'}"
	>
		{#if isExtraIcon(icon)}<ExtraIcon name={icon} />{:else}<Icon name={icon} />{/if}
	</span>
	<span class="min-w-0 flex-1">
		<span class="block text-[1.0625rem] font-semibold">{title}</span>
		{#if children}
			<span class="mt-0.5 block text-sm leading-relaxed text-mute">{@render children()}</span>
		{/if}
	</span>
{/snippet}

{#if href}
	<!-- The page that uses the row resolves the address. -->
	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<a
		{href}
		class="group -mx-3 flex items-center gap-4 rounded-2xl px-3 py-3.5 transition-colors duration-150 hover:bg-soft sm:-mx-4 sm:px-4"
	>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{@render content()}
	</a>
{:else}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5">
		<div class="flex min-w-0 flex-1 basis-64 items-center gap-4">{@render content()}</div>
		{#if action}<div class="flex-none max-sm:pl-15">{@render action()}</div>{/if}
	</div>
{/if}
