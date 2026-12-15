<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	const missing = $derived(page.status === 404);
</script>

<svelte:head>
	<title>{missing ? 'Page not found' : 'Something went wrong'} · Kairan</title>
</svelte:head>

<h1>{missing ? "We can't find that page" : 'Something went wrong'}</h1>
<p>
	{missing
		? 'The link may be mistyped, or the document may have been removed.'
		: (page.error?.message ?? 'Please try again in a moment.')}
</p>
<p><a href={resolve('/')}>Go to the start page</a></p>
{#if page.error?.requestId}
	<p class="reference">Reference: {page.error.requestId}</p>
{/if}

<style>
	.reference {
		color: var(--mute);
		font-size: 0.875rem;
	}
</style>
