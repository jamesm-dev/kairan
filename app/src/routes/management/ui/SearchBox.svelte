<script lang="ts">
	import { cls } from './styles.ts';

	/** Shared by Specs and Team. The Board keeps its own: its Clear reports four filters together. */
	let {
		label,
		placeholder,
		value,
		onchange,
		shown,
		total,
		noun
	}: {
		label: string;
		placeholder: string;
		value: string;
		onchange: (value: string) => void;
		shown: number;
		total: number;
		noun: string;
	} = $props();
</script>

<div class="flex flex-wrap items-center gap-3">
	<label class="max-w-[78ch] min-w-[12rem] flex-1">
		<span class="visually-hidden">{label}</span>
		<input
			type="search"
			class={cls.field}
			{placeholder}
			{value}
			oninput={(e) => onchange(e.currentTarget.value)}
		/>
	</label>
	{#if value.trim()}
		<button type="button" class={cls.clear} onclick={() => onchange('')}>
			Clear · showing {shown} of {total}
			{noun}
		</button>
	{/if}
</div>
