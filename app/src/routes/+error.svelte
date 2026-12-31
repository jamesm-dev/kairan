<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	const missing = $derived(page.status === 404);
</script>

<svelte:head>
	<title>{missing ? 'Page not found' : 'Something went wrong'} · Kairan</title>
</svelte:head>

<div class="mx-auto max-w-[44rem] space-y-4 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">
		{missing ? "We can't find that page" : 'Something went wrong'}
	</h1>
	<p>
		{missing
			? 'The link may be mistyped, or the document may have been removed.'
			: (page.error?.message ?? 'Please try again in a moment.')}
	</p>
	<p><a class="underline underline-offset-2" href={resolve('/')}>Go to the start page</a></p>
	{#if page.error?.requestId}
		<p class="text-sm text-mute">Reference: {page.error.requestId}</p>
	{/if}
</div>
