<script lang="ts">
	import { resolve } from '$app/paths';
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

<!--
	The bar above the document: where it is on the left, who can see it on the right. It stays at the top
	while the document scrolls under it: below the phone's top bar (53px), at the very top from `md` up.
	The negative margins pull it out to the edges of the page's padding.
-->
<div
	class="sticky top-[53px] z-10 -mx-5 -mt-[clamp(1rem,4vw,2.5rem)] mb-[clamp(1.5rem,4vw,2.5rem)] flex min-h-14 items-center justify-between gap-3 border-b border-line bg-paper/85 px-5 py-1.5 backdrop-blur-md sm:-mx-8 sm:px-8 md:top-0"
>
	<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-2 text-sm">
		<a class="flex-none text-mute hover:text-ink" href={resolve('/(app)/documents')}>Documents</a>
		<!-- On a phone the title is only in the heading below: the bar keeps its room for who can see it. -->
		<span aria-hidden="true" class="text-mute max-sm:hidden">/</span>
		<span aria-current="page" class="truncate font-medium max-sm:hidden">{doc.title}</span>
	</nav>
	<div class="flex flex-none items-center gap-2">
		{#if data.page.permissions.includes('doc:edit')}
			<a class={buttonSm} href={resolve('/(app)/documents/[id]/edit', { id: doc.id })}>
				{data.page.hasDraft ? 'Continue draft' : 'Edit'}
			</a>
		{/if}
		<Reach reach={data.page.reach} {form} title={doc.title} />
	</div>
</div>

<DocumentBody {doc} />
