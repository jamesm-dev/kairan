<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import type { CallbackData } from '#lib/server/sign-in/routes.ts';

	/**
	 * What a provider's callback page shows when it did not redirect (ADR-0045, TSK-35B451): why the sign-in
	 * stopped, or a new account's recovery codes, shown once as the sign-in page's codes step shows them.
	 */
	let { data }: { data: CallbackData } = $props();

	const solid =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink bg-ink px-4 font-semibold text-paper no-underline not-disabled:hover:bg-ink/85';
	const quiet = 'underline underline-offset-2';
	const heading = 'text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]';

	// The account was made while this page was loading, so the header learns who is signed in now.
	onMount(() => {
		if (data.ok) void invalidate('app:account');
	});
</script>

<svelte:head>
	<title>{data.ok ? 'Your recovery codes' : 'Sign-in stopped'} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	{#if data.ok}
		<h1 class={heading}>Your recovery codes</h1>
		<p>
			Save these recovery codes somewhere safe. Each one lets you back in once if you lose your way
			in. This is the only time they are shown.
		</p>
		<ul role="list" class="grid gap-1 rounded-xl border border-line bg-soft p-4 font-mono">
			{#each data.codes as code (code)}
				<li>{code}</li>
			{/each}
		</ul>
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- `to` is a path on this site, checked by the server -->
		<a class={solid} href={data.to ?? resolve('/(app)/dashboard')}>Continue</a>
	{:else}
		<h1 class={heading}>Sign-in with {data.provider} stopped</h1>
		<p role="alert" class="rounded-r-lg border-l-[3px] border-red bg-soft px-3 py-2">
			{data.message}
		</p>
		<p>
			<!-- resolve() plus a path the server has checked -->
			<!-- eslint-disable svelte/no-navigation-without-resolve -->
			<a
				class={quiet}
				href={data.to
					? `${resolve('/signin')}?to=${encodeURIComponent(data.to)}`
					: resolve('/signin')}
			>
				Back to sign in
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</p>
	{/if}
</div>
