<script lang="ts">
	import { page } from '$app/state';
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';

	/** A day and a time, in the reader's own time zone, which is named (UTC when it is not known). */
	let { at }: { at: Date } = $props();

	// The zone comes from a cookie the browser saved, so the server and the browser write the same time.
	const zone = $derived(zoneOf(page.data.timeZone));
</script>

<time datetime={at.toISOString()}>{formatMoment(at, zone)}</time>
