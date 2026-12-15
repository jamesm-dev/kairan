<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	// Inside the app an error keeps the sidebar and the page's frame, so the person can carry on from
	// it. Without this page the root one would be drawn with neither: the root layout leaves the frame
	// to this group for anyone signed in.
	const missing = $derived(page.status === 404);
	const signedIn = $derived(!!page.data.account);
</script>

<svelte:head>
	<title>{missing ? 'Page not found' : 'Something went wrong'} · Kairan</title>
</svelte:head>

<div class="space-y-4">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">
		{missing ? "We can't find that page" : 'Something went wrong'}
	</h1>
	<p>
		{missing
			? 'The link may be mistyped, or the document may have been removed.'
			: (page.error?.message ?? 'Please try again in a moment.')}
	</p>
	<p>
		{#if signedIn}
			<a class="underline underline-offset-2" href={resolve('/(app)/dashboard')}>
				Go to your dashboard
			</a>
		{:else}
			<a class="underline underline-offset-2" href={resolve('/')}>Go to the start page</a>
		{/if}
	</p>
	{#if page.error?.requestId}
		<p class="text-sm text-mute">Reference: {page.error.requestId}</p>
	{/if}
</div>
