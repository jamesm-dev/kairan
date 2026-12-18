<script lang="ts">
	import { page } from '$app/state';
	import { formatDay, zoneOf } from '#lib/time-zone.ts';

	let { at }: { at: Date } = $props();

	// The zone comes from a cookie the browser saved, so the server and the browser write the same day.
	const zone = $derived(zoneOf(page.data.timeZone));
</script>

<time datetime={at.toISOString()}>{formatDay(at, zone)}</time>
