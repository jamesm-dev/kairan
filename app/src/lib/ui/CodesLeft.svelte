<script lang="ts">
	import { problemBox } from '#lib/ui/styles.ts';

	/**
	 * Said when few recovery codes are left, the same on the dashboard and the account page. Nothing
	 * otherwise.
	 */
	let { left }: { left: number } = $props();
</script>

{#if left <= 2}
	<p class={problemBox}>
		You are running low on recovery codes. If you forget your password and have none left, you will
		not be able to get back in.
	</p>
{/if}
