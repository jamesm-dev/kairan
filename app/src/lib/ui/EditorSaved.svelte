<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { zoneOf } from '#lib/time-zone.ts';

	/**
	 * When the draft was last saved, in words. The server does not know the reader's clock, so it says
	 * only "Draft saved"; the browser adds how long ago once the page is running.
	 */
	let { savedAt }: { savedAt: Date | null } = $props();

	let now = $state<number | null>(null);
	onMount(() => {
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	const ago = $derived.by(() => {
		if (!savedAt || now === null) return '';
		const minutes = Math.floor(Math.max(0, now - savedAt.getTime()) / 60_000);
		if (minutes < 1) return 'just now';
		if (minutes < 60) return `${minutes} min ago`;
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return `${hours} h ago`;
		return new Intl.DateTimeFormat('en-GB', {
			dateStyle: 'medium',
			timeZone: zoneOf(page.data.timeZone)
		}).format(savedAt);
	});
</script>

<span class="text-sm text-mute">
	{#if savedAt}Draft saved{ago ? ` ${ago}` : ''}{:else}Not saved yet{/if}
</span>
