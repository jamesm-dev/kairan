<script lang="ts">
	import SignInResult from '#lib/ui/SignInResult.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<SignInResult {data} />

<style>
	/* The site's header is written before a new account exists, so its link could say "Sign in" to someone this page
	has just signed in. This page has its own way on, and no script to correct the header (+page.ts). A style rather
	than a check in the layout, which every page's script would carry. */
	:global(header) {
		display: none;
	}
</style>
