<script lang="ts">
	import { resolve } from '$app/paths';
	import CodesLeft from '#lib/ui/CodesLeft.svelte';
	import { panelTitle, soft } from '#lib/ui/styles.ts';
	import TileRow from '#lib/ui/TileRow.svelte';
	import type { PageProps } from './$types';

	/** Who is signed in, the way back in, and the way out. The same calm rows as the dashboard. */
	let { data }: PageProps = $props();
	const CODES = 10;
</script>

<svelte:head>
	<title>Your account · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-12">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Your account</h1>
		<p class="mt-3 text-mute">Signed in as {data.account?.email}.</p>
	</div>

	<section class="space-y-3" aria-labelledby="codes-heading">
		<h2 id="codes-heading" class={panelTitle}>Recovery codes</h2>
		<CodesLeft left={data.codesLeft} />
		<TileRow icon="key" title="Recovery codes left: {data.codesLeft} of {CODES}">
			Each code lets you back in once if you forget your password.
			<!-- The same number, drawn: one mark for each code, filled while it can still be used. -->
			<span aria-hidden="true" class="mt-3 flex gap-1.5">
				{#each { length: CODES }, i (i)}
					<span class="h-1.5 w-5 rounded-full {i < data.codesLeft ? 'bg-hi' : 'bg-soft'}"></span>
				{/each}
			</span>
		</TileRow>
	</section>

	<section class="space-y-3" aria-labelledby="session-heading">
		<h2 id="session-heading" class={panelTitle}>This browser</h2>
		<TileRow icon="sign-out" title="You are signed in here">
			Signing out ends your session in this browser.
			{#snippet action()}
				<form method="POST" action={resolve('/signout')}>
					<button class={soft} type="submit">Sign out</button>
				</form>
			{/snippet}
		</TileRow>
	</section>
</div>
