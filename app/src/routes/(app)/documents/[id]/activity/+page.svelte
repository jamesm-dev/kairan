<script lang="ts">
	import { resolve } from '$app/paths';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import { buttonSm } from '#lib/ui/styles.ts';
	import ActivityLists from '../ActivityLists.svelte';
	import History from '../History.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const title = $derived(data.history.title);
</script>

<svelte:head>
	<title>Activity in {title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<EditorBar id={data.id} {title} current="Activity">
	{#snippet actions()}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]', { id: data.id })}>Open document</a>
	{/snippet}
</EditorBar>

<div>
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Activity</h1>
	<p class="mt-3 text-mute">{title}</p>
	<ActivityLists pending={data.pending} checks={data.checks} parts={data.parts} fullPage>
		<History
			history={data.history}
			base={resolve('/(app)/documents/[id]/activity', { id: data.id })}
		/>
	</ActivityLists>
</div>
