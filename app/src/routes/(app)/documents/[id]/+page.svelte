<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import WidthHandle from '#lib/ui/WidthHandle.svelte';
	import Activity from './Activity.svelte';
	import Reach from './Reach.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const doc = $derived(data.page.document);
	const here = $derived(resolve('/(app)/documents/[id]', { id: doc.id }));
	const ownDraft = $derived(resolve('/(app)/documents/[id]/edit', { id: doc.id }));

	// Two ways to change the text: the team owner edits it in place, and anyone with doc:edit, the owner
	// too, writes a private draft. Only the owner gets the forms in `reach.manage`.
	// A solo document's owner edits in place too, and can rename it there (ADR-0044).
	const solo = $derived(data.page.solo);
	const isOwner = $derived(data.page.reach.manage !== null || solo);
	const drafts = $derived(data.page.permissions.includes('doc:edit'));
	// An archived document is read-only: no pencil, whoever owns it.
	const archivedAt = $derived(doc.archivedAt);
	const canDelete = $derived(data.page.permissions.includes('doc:delete'));
	// A tap or click on a block opens the same record its "Why?" link does, unless it landed on something
	// else that is clickable. It waits a moment, so a double or triple click that selects words is not taken
	// for a tap, and nothing happens once words are selected. Without script the link does it alone.
	let waiting: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(waiting));
	function pick(e: MouseEvent) {
		clearTimeout(waiting);
		const hit = e.target instanceof Element ? e.target : null;
		const root = e.currentTarget instanceof Element ? e.currentTarget : null;
		if (!hit || !root || e.detail > 1 || hit.closest('a, button, input, textarea, summary')) return;
		const id = hit.closest('[data-line]')?.getAttribute('data-line');
		if (!id) return;
		waiting = setTimeout(() => {
			// A link no longer on the page would still navigate, with a full page load.
			if (!root.isConnected || window.getSelection()?.toString()) return;
			for (const link of root.querySelectorAll<HTMLAnchorElement>('a.line-why'))
				if (link.dataset.line === id) link.click();
		}, 250);
	}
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
	{#if solo}
		<p class="text-sm text-mute">
			Only you can read this. Nobody else is asked about a change.
			<a class="underline" href={resolve('/(app)/documents/[id]/link', { id: doc.id })}>
				Share with a link
			</a>
		</p>
	{:else}
		<Reach reach={data.page.reach} {form} title={doc.title} editing={data.editor !== null} />
	{/if}
</DocumentBar>

{#if data.Archive}
	<data.Archive {archivedAt} {canDelete} {form} />
{/if}

{#if data.editor && data.OwnerEdit}
	<!-- What is typed belongs to one document: another one starts afresh. -->
	{#key doc.id}
		<data.OwnerEdit
			id={doc.id}
			editor={data.editor}
			{refused}
			draft={!drafts ? 'none' : data.page.hasDraft ? 'has' : 'may'}
			{solo}
		/>
	{/key}
{:else}
	<!-- Keyboard: every block has its own link, in the tab order. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div onclick={pick}>
		<DocumentBody
			{doc}
			edit={archivedAt ? undefined : isOwner ? `${here}?edit` : drafts ? ownDraft : undefined}
			draft={drafts && data.page.hasDraft ? ownDraft : undefined}
		/>
	</div>
	{#if data.Unresolved}
		<data.Unresolved pending={data.pending} documentId={doc.id} />
	{/if}
	{#if data.lineId && data.line && data.LineRecord}
		{#key data.lineId}
			<data.LineRecord record={data.line} lineId={data.lineId} documentId={doc.id}>
				{#snippet edge(peek: HTMLElement | undefined)}
					<WidthHandle
						panel={peek}
						controls="line-record"
						label="Width of this panel"
						class="max-md:hidden"
					/>
				{/snippet}
			</data.LineRecord>
		{/key}
	{/if}
{/if}

{#if !solo}
	<Activity
		history={data.history}
		pending={data.pending}
		checks={data.checks}
		parts={data.parts}
		saved={data.activity}
		documentId={doc.id}
		editing={data.editor !== null}
	/>
{/if}
