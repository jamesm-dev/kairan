<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import Icon from '#lib/ui/Icon.svelte';

	/**
	 * A list to choose from, as a soft surface with no outline. It draws its own arrow: Safari paints its
	 * grey one over a rounded, outline-free list. `on` is what it lies on: the open page, a soft panel, or
	 * a row that turns soft under the pointer (the row needs `group`). Its options go inside.
	 */
	let {
		on = 'page',
		small = false,
		class: extra = '',
		children,
		...rest
	}: Omit<HTMLSelectAttributes, 'size'> & {
		on?: 'page' | 'panel' | 'row';
		small?: boolean;
		children: Snippet;
	} = $props();

	const surface = {
		page: 'bg-soft',
		panel: 'bg-paper',
		row: 'bg-soft group-hover:bg-panel'
	};
</script>

<span class="relative {small ? 'inline-flex' : 'flex'} {extra}">
	<select
		{...rest}
		class="w-full cursor-pointer appearance-none truncate transition-colors duration-150 hover:bg-hi {surface[
			on
		]} {small
			? 'min-h-9 rounded-lg pr-8 pl-3 text-sm'
			: 'min-h-11 rounded-xl pr-10 pl-4 text-[0.9375rem] sm:min-h-10'}"
	>
		{@render children()}
	</select>
	<span
		aria-hidden="true"
		class="pointer-events-none absolute inset-y-0 flex rotate-90 items-center text-mute [&_svg]:size-4 {small
			? 'right-2'
			: 'right-3.5'}"
	>
		<Icon name="chevron-right" />
	</span>
</span>
