<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ACTIVITY_COOKIE } from '#lib/activity.ts';
	import { ONE_YEAR } from '#lib/sidebar.ts';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import DocumentBody from '#lib/ui/DocumentBody.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { buttonSm } from '#lib/ui/styles.ts';
	import Activity, { FOLD_FORM, PANEL } from './Activity.svelte';
	import Reach from './Reach.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const doc = $derived(data.page.document);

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
	{#if data.page.permissions.includes('doc:edit')}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]/edit', { id: doc.id })}>
			{data.page.hasDraft ? 'Continue draft' : 'Edit'}
		</a>
	{/if}
	<button
		type="button"
		popovertarget={PANEL}
		aria-label="Activity"
		title="Activity"
		class="{iconButton} xl:hidden"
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
	<Reach reach={data.page.reach} {form} title={doc.title} />
</DocumentBar>

<DocumentBody {doc} />

<Activity history={data.history} {docked} documentId={doc.id} />
