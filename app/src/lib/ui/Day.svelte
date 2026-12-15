<script lang="ts">
	import { onMount } from 'svelte';

	let { at }: { at: Date } = $props();

	// The server does not know the reader's time zone, so it writes the date in UTC. The browser then
	// corrects it, which can move it by a day.
	let timeZone = $state<string | undefined>('UTC');
	onMount(() => (timeZone = undefined));
	const day = $derived(new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone }));
</script>

<time datetime={at.toISOString()}>{day.format(at)}</time>
