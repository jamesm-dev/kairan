<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import { buttonSm } from '#lib/ui/styles.ts';
	import Activity from './Activity.svelte';
	import OwnerEdit from './OwnerEdit.svelte';
	import Reach from './Reach.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const doc = $derived(data.page.document);
	const here = $derived(resolve('/(app)/documents/[id]', { id: doc.id }));

	// Two ways to change the text: the team owner edits it in place, and anyone with doc:edit, the owner
	// too, writes a private draft. Only the owner gets the forms in `reach.manage`.
	const isOwner = $derived(data.page.reach.manage !== null);
	const drafts = $derived(data.page.permissions.includes('doc:edit'));
	const refused = $derived(
		form?.where === 'edit' && form.version !== undefined
			? {
					problem: form.problem,
					text: form.text,
					reason: form.reason,
					version: form.version,
					movedOn: form.movedOn
				}
			: undefined
	);
</script>

<svelte:head>
	<title>{doc.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<DocumentBar current={doc.title}>
	{#if !data.editor}
		{#if drafts && (data.page.hasDraft || !isOwner)}
			<a
				class="{buttonSm} {isOwner ? '@max-xl/bar:hidden' : ''}"
				href={resolve('/(app)/documents/[id]/edit', { id: doc.id })}
			>
				{data.page.hasDraft ? 'Continue draft' : 'Edit'}
			</a>
		{/if}
		{#if isOwner}
			<a class={buttonSm} href="{here}?edit">Edit</a>
		{/if}
	{/if}
	<!-- Who can see it, while editing too: its forms answer here and, once the page's script runs, leave
	     what is typed alone. -->
	<Reach reach={data.page.reach} {form} title={doc.title} editing={data.editor !== null} />
</DocumentBar>

{#if data.editor}
	<!-- What is typed belongs to one document: another one starts afresh. -->
	{#key doc.id}
		<OwnerEdit
			id={doc.id}
			title={doc.title}
			editor={data.editor}
			{refused}
			draft={!drafts ? 'none' : data.page.hasDraft ? 'has' : 'may'}
		/>
	{/key}
{:else}
	<DocumentBody {doc} />
{/if}

<Activity
	history={data.history}
	saved={data.activity}
	documentId={doc.id}
	editing={data.editor !== null}
/>
