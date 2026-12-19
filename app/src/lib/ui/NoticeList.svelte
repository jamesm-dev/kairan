<script lang="ts">
	import NoticeItem from '#lib/ui/NoticeItem.svelte';
	import type { NoticeItem as Notice } from '#lib/server/notices/read.ts';

	/** A list of notices, each opened by its own form. `label` names the list for a screen reader. */
	let { items, label, action }: { items: Notice[]; label: string; action: string } = $props();
</script>

<ul role="list" aria-label={label} class="space-y-1">
	{#each items as item (item.id)}
		<li><NoticeItem {item} {action} /></li>
	{/each}
</ul>
