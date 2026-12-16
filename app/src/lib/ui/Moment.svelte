<script lang="ts">
	import { onMount } from 'svelte';

	/** A day and a time, in the reader's own time zone. */
	let { at }: { at: Date } = $props();

	// The server does not know the reader's time zone, so it writes the time in UTC. The browser then
	// corrects it.
	let timeZone = $state<string | undefined>('UTC');
	onMount(() => (timeZone = undefined));
	const when = $derived(
		new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone })
	);
</script>

<time datetime={at.toISOString()}>{when.format(at)}</time>
