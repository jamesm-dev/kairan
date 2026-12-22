<script lang="ts">
	import { resolve } from '$app/paths';
	import ConfirmPassword from '#lib/ui/ConfirmPassword.svelte';
	import ExtraIcon from '#lib/ui/ExtraIcon.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import TileRow from '#lib/ui/TileRow.svelte';
	import { panelText, panelTitle, problemBox, soft } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	/**
	 * The team's data, for its owner (ADR-0039): one signed file with the team's documents and its whole record,
	 * for keeping. The row's button opens the password sheet, whose form posts to its own address and answers
	 * with the file, so it works without script.
	 */
	let { data }: PageProps = $props();
	const SHEET = 'download-team-data';

	/** What the file holds (ADR-0039 rule 3). The privacy page says the same at more length. */
	const HOLDS = [
		'The team, its roles and departments, and its members, past and present.',
		'Every document, with its steps and who may see it.',
		'Every entry of the record, with its words.',
		'Changes waiting or settled, their steps and the answers given.',
		'What the clash checker found, and its combined versions and wording passes.',
		'Each check’s usage, and the team’s monthly limit for checks.'
	];
	/** What it never holds (ADR-0039 rule 4). */
	const LEAVES_OUT = [
		'Passwords, sessions, recovery codes and the links that let someone back in.',
		'Assistants’ keys, invite links, and the team’s own AI key.',
		'Anyone’s private drafts, notices and emails.',
		'The words people gave their assistants.',
		'Wording suggestions: each belongs to one person, and the record keeps only that one was made.'
	];
</script>

<svelte:head>
	<title>Team data · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet mark(held: boolean)}
	<span
		aria-hidden="true"
		class="mt-0.5 inline-flex size-5 flex-none items-center justify-center rounded-full {held
			? 'bg-green/12 text-green'
			: 'bg-paper text-mute'} [&_svg]:size-3.5 [&_svg]:stroke-[2.5]"
	>
		{#if held}<ExtraIcon name="check" />{:else}<Icon name="close" />{/if}
	</span>
{/snippet}

{#snippet download()}
	<button class={soft} type="button" popovertarget={SHEET}>Download</button>
{/snippet}

<div class="space-y-12">
	<section class="space-y-3" aria-labelledby="data-heading">
		<h2 id="data-heading" class={panelTitle}>Your team’s data</h2>
		<p class={panelText}>
			One file with every document of the team, archived ones too, and the whole record of what was
			changed, by whom and why. Keep it somewhere safe: if the database is ever lost, whoever runs
			Kairan can put the team back from it.
		</p>
		<!-- Said on the page as well as in the sheet: without script the sheet stays shut after an answer. -->
		{#if data.refused}
			<p class={problemBox}>{data.refused}</p>
		{/if}
		<TileRow icon="download" title="Download a copy" action={data.ready ? download : undefined}>
			{#if data.ready}
				One signed file, for keeping. It cannot be changed and put back.
			{:else}
				Not switched on yet: this site has no TEAM_KEY_SECRET to sign it with. Ask whoever runs
				Kairan.
			{/if}
		</TileRow>
		<p class="text-sm leading-relaxed font-semibold">
			The file holds every member’s email address and the whole record. Keep it as carefully as you
			keep the site itself.
		</p>
		<p class={panelText}>
			Each download is written in the record, with how much it held and never what. To put it back,
			whoever runs Kairan uses <code>pnpm restore</code>, into a database nobody uses yet: it is for
			a lost database, not for undoing a change.
		</p>
	</section>

	<!-- Side by side: what the file holds, each with a tick, and what it never holds, each with a cross. -->
	<section class="grid gap-4 sm:grid-cols-2" aria-label="What the file holds and leaves out">
		<div class="rounded-2xl bg-green/6 p-5 ring-1 ring-green/20 ring-inset">
			<div class="flex items-center gap-3">
				<span
					aria-hidden="true"
					class="inline-flex size-10 flex-none items-center justify-center rounded-xl bg-green/12 text-green [&_svg]:size-5"
				>
					<ExtraIcon name="check" />
				</span>
				<div>
					<h3 class={panelTitle}>What is in it</h3>
					<p class="text-sm text-mute">Everything the team needs to be put back.</p>
				</div>
			</div>
			<ul role="list" class="mt-4 space-y-2.5 text-sm leading-relaxed">
				{#each HOLDS as item (item)}
					<li class="flex gap-2.5">{@render mark(true)}{item}</li>
				{/each}
			</ul>
		</div>
		<div class="rounded-2xl bg-soft p-5">
			<div class="flex items-center gap-3">
				<span
					aria-hidden="true"
					class="inline-flex size-10 flex-none items-center justify-center rounded-xl bg-paper text-mute [&_svg]:size-5"
				>
					<Icon name="lock" />
				</span>
				<div>
					<h3 class={panelTitle}>What is left out</h3>
					<p class="text-sm text-mute">Kept out on purpose: never in the file.</p>
				</div>
			</div>
			<ul role="list" class="mt-4 space-y-2.5 text-sm leading-relaxed text-mute">
				{#each LEAVES_OUT as item (item)}
					<li class="flex gap-2.5">{@render mark(false)}{item}</li>
				{/each}
			</ul>
		</div>
	</section>
</div>

{#if data.ready}
	<ConfirmPassword
		id={SHEET}
		title="Download your team’s data"
		line="One file, for keeping somewhere safe."
		action={resolve('/(app)/team/backup/copy')}
		button="Confirm and download"
		download
		problem={data.refused}
		reopen={data.refused !== null}
	/>
{/if}
