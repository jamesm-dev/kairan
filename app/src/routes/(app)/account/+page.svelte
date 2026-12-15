<script lang="ts">
	import { resolve } from '$app/paths';
	import { button, panel, panelTitle, problemBox } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	// The dashboard's panels, so the two pages read as one app.
	const card = `${panel} p-5 sm:p-6`;
</script>

<svelte:head>
	<title>Your account · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<div class="space-y-2">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Your account</h1>
		<p class="text-mute">
			Signed in as <b class="font-semibold text-ink">{data.account?.email}</b>
		</p>
	</div>

	<div class="grid gap-6 lg:grid-cols-2 lg:items-start">
		<section class="{card} space-y-3" aria-labelledby="codes-heading">
			<h2 id="codes-heading" class={panelTitle}>Recovery codes</h2>
			<p>Recovery codes left: {data.codesLeft} of 10</p>
			<p class="text-sm text-mute">Each code lets you back in once if you forget your password.</p>
			{#if data.codesLeft <= 2}
				<p class={problemBox}>
					You are running low on recovery codes. If you forget your password and have none left, you
					will not be able to get back in.
				</p>
			{/if}
		</section>

		<section class="{card} space-y-3" aria-labelledby="signout-heading">
			<h2 id="signout-heading" class={panelTitle}>Sign out</h2>
			<p class="text-sm text-mute">Ends your session in this browser.</p>
			<form method="POST" action={resolve('/signout')}>
				<button class={button} type="submit">Sign out</button>
			</form>
		</section>
	</div>
</div>
