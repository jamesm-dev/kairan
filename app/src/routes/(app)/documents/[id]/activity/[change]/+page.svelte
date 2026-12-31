<script lang="ts">
	import { resolve } from '$app/paths';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import { buttonSm } from '#lib/ui/styles.ts';
	import Pending from '../../Pending.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>One change to {data.pending.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<EditorBar id={data.id} title={data.pending.title} current="One change">
	{#snippet actions()}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]/activity', { id: data.id })}>
			All activity
		</a>
	{/snippet}
</EditorBar>

<div>
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">One change</h1>
	<p class="mt-3 mb-8 text-mute">{data.pending.title}</p>
	<Pending pending={data.pending} checks={data.checks} parts={data.parts} pad="" whole />
</div>
