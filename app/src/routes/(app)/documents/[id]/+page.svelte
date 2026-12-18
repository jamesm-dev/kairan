<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import Activity from './Activity.svelte';
	import Archive from './Archive.svelte';
	import OwnerEdit from './OwnerEdit.svelte';
	import Reach from './Reach.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const doc = $derived(data.page.document);
	const here = $derived(resolve('/(app)/documents/[id]', { id: doc.id }));
	const ownDraft = $derived(resolve('/(app)/documents/[id]/edit', { id: doc.id }));

	// Two ways to change the text: the team owner edits it in place, and anyone with doc:edit, the owner
	// too, writes a private draft. Only the owner gets the forms in `reach.manage`.
	const isOwner = $derived(data.page.reach.manage !== null);
	const drafts = $derived(data.page.permissions.includes('doc:edit'));
	// An archived document is read-only: no pencil, whoever owns it.
	const archivedAt = $derived(doc.archivedAt);
	const canDelete = $derived(data.page.permissions.includes('doc:delete'));
	const refused = $derived(
		form?.where === 'edit' && form.version !== undefined
			? {
					problem: form.problem,
					text: form.text,
					title: form.title,
					baseTitle: form.baseTitle,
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
	<!-- Who can see it, while editing too: its forms answer here and, once the page's script runs, leave
	     what is typed alone. -->
	<Reach reach={data.page.reach} {form} title={doc.title} editing={data.editor !== null} />
</DocumentBar>

<Archive {archivedAt} {canDelete} {form} />

{#if data.editor}
	<!-- What is typed belongs to one document: another one starts afresh. -->
	{#key doc.id}
		<OwnerEdit
			id={doc.id}
			editor={data.editor}
			{refused}
			draft={!drafts ? 'none' : data.page.hasDraft ? 'has' : 'may'}
		/>
	{/key}
{:else}
	<DocumentBody
		{doc}
		edit={archivedAt ? undefined : isOwner ? `${here}?edit` : drafts ? ownDraft : undefined}
		draft={drafts && data.page.hasDraft ? ownDraft : undefined}
	/>
{/if}

<Activity
	history={data.history}
	pending={data.pending}
	saved={data.activity}
	documentId={doc.id}
	editing={data.editor !== null}
/>
