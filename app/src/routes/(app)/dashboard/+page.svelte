<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import { button, panel, panelTitle, problemBox } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const card = `${panel} p-5 sm:p-6`;
</script>

<svelte:head>
	<title>Dashboard · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<div class="space-y-2">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Dashboard</h1>
		<p class="text-mute">
			Welcome back. Signed in as <b class="font-semibold text-ink">{data.account?.email}</b>
		</p>
	</div>

	{#if !data.member}
		<section class="{card} space-y-3" aria-labelledby="start-heading">
			<h2 id="start-heading" class={panelTitle}>You are not in a team yet</h2>
			<p>Start your own team, or open the invite link someone sent you to join theirs.</p>
			<p>
				<a class={button} href={resolve('/(app)/start')}> Start your team </a>
			</p>
		</section>
	{/if}

	<div class="grid gap-6 lg:grid-cols-[3fr_2fr] lg:items-start">
		<section class="{card} space-y-3" aria-labelledby="documents-heading">
			<h2 id="documents-heading" class={panelTitle}>Documents</h2>
			<DocumentList documents={data.documents} />
			<p class="text-sm">
				<a class="underline underline-offset-2" href={resolve('/(app)/documents')}>All documents</a>
			</p>
		</section>

		<section class="{card} space-y-3" aria-labelledby="account-heading">
			<h2 id="account-heading" class={panelTitle}>Account</h2>
			<p>Recovery codes left: {data.codesLeft} of 10</p>
			{#if data.codesLeft <= 2}
				<p class={problemBox}>
					You are running low on recovery codes. If you forget your password and have none left, you
					will not be able to get back in.
				</p>
			{/if}
			<p class="text-sm">
				<a class="underline underline-offset-2" href={resolve('/(app)/account')}>
					Open your account
				</a>
			</p>
		</section>
	</div>
</div>
