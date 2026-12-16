<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ACTIVITY_COOKIE } from '#lib/activity.ts';
	import { ONE_YEAR } from '#lib/sidebar.ts';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { buttonSm, ghostSm, solidSm } from '#lib/ui/styles.ts';
	import Activity, { FOLD_FORM, PANEL } from './Activity.svelte';
	import OwnerEdit, { OWNER_FORM } from './OwnerEdit.svelte';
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
	let preview = $state(false);
	let saving = $state(false);
	let mounted = $state(false);
	onMount(() => (mounted = true));
	// Editing starts on the text, not on the preview it may have been left on last time.
	$effect(() => {
		if (!data.editor) preview = false;
	});

	// The activity panel beside the text, from xl up, until folded away (ADR-0018). With script the fold
	// acts at once and keeps the choice; without it, the form does the same.
	let docked = $derived(data.activity === 'open');
	function fold(event: SubmitEvent) {
		event.preventDefault();
		docked = !docked;
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${ACTIVITY_COOKIE}=${docked ? 'open' : 'folded'}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
	}
	const back = $derived(page.url.pathname + page.url.search);

	const iconButton =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
</script>

<svelte:head>
	<title>{doc.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<DocumentBar current={doc.title}>
	{#if data.editor}
		{#if mounted}
			<button type="button" class={ghostSm} onclick={() => (preview = !preview)}>
				{preview ? 'Write' : 'Preview'}
			</button>
		{/if}
		<a class={buttonSm} href={here}>Cancel</a>
		<button type="submit" form={OWNER_FORM} disabled={saving} class={solidSm}>Save</button>
	{:else}
		{#if drafts && (data.page.hasDraft || !isOwner)}
			<a
				class="{buttonSm} {isOwner ? 'max-sm:hidden' : ''}"
				href={resolve('/(app)/documents/[id]/edit', { id: doc.id })}
			>
				{data.page.hasDraft ? 'Continue draft' : 'Edit'}
			</a>
		{/if}
		{#if isOwner}
			<a class={buttonSm} href="{here}?edit">Edit</a>
		{/if}
	{/if}
	<button
		type="button"
		popovertarget={PANEL}
		aria-label="Activity"
		title="Activity"
		class="{iconButton} xl:hidden {data.editor ? 'max-sm:hidden' : ''}"
	>
		<Icon name="activity" />
	</button>
	<form method="POST" action={resolve('/activity')} id={FOLD_FORM} onsubmit={fold}>
		<input type="hidden" name="back" value={back} />
		<input type="hidden" name="to" value={docked ? 'folded' : 'open'} />
		<button
			type="submit"
			aria-label="Activity"
			aria-expanded={docked}
			aria-controls={PANEL}
			title={docked ? 'Fold the activity panel away' : 'Show the activity panel'}
			class="{iconButton} max-xl:hidden {docked ? 'bg-soft text-ink' : ''}"
		>
			<Icon name="activity" />
		</button>
	</form>
	{#if !data.editor}<Reach reach={data.page.reach} {form} title={doc.title} />{/if}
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
			bind:preview
			bind:saving
		/>
	{/key}
{:else}
	<DocumentBody {doc} />
{/if}

<Activity history={data.history} {docked} documentId={doc.id} />
