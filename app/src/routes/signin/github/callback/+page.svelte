<script lang="ts">
	import SignInResult from '#lib/ui/SignInResult.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<SignInResult {data} />
