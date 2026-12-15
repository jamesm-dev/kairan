<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import { buttonSm } from '#lib/ui/styles.ts';
	import Reach from './Reach.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const doc = $derived(data.page.document);
</script>

<svelte:head>
	<title>{doc.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<DocumentBar current={doc.title}>
	{#if data.page.permissions.includes('doc:edit')}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]/edit', { id: doc.id })}>
			{data.page.hasDraft ? 'Continue draft' : 'Edit'}
		</a>
	{/if}
	<Reach reach={data.page.reach} {form} title={doc.title} />
</DocumentBar>

<DocumentBody {doc} />
