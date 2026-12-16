<script lang="ts">
	import { resolve } from '$app/paths';
	import CodesLeft from '#lib/ui/CodesLeft.svelte';
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import { ghostSm, panelTitle, solid } from '#lib/ui/styles.ts';
	import TileRow from '#lib/ui/TileRow.svelte';
	import type { PageProps } from './$types';

	/**
	 * Home: what waits for this person, when anything does, then the documents to open, then the account.
	 * Open space and soft tiles, like a document's page.
	 */
	let { data }: PageProps = $props();
	const { answer, settle, back } = $derived(data.waiting);
</script>

<svelte:head>
	<title>Dashboard · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-12">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Dashboard</h1>
		<p class="mt-3 text-mute">Welcome back, {data.account?.email}.</p>
	</div>

	{#if !data.member}
		<section class="space-y-4 rounded-2xl bg-soft p-6 sm:p-8" aria-labelledby="start-heading">
			<div class="space-y-1.5">
				<h2 id="start-heading" class={panelTitle}>You are not in a team yet</h2>
				<p class="leading-relaxed text-mute">
					Start your own team, or open the invite link someone sent you to join theirs.
				</p>
			</div>
			<a class={solid} href={resolve('/(app)/start')}>Start your team</a>
		</section>
	{/if}

	{#if answer.length > 0 || settle.length > 0 || back.length > 0}
		<section class="space-y-3" aria-labelledby="waiting-heading">
			<h2 id="waiting-heading" class={panelTitle}>Waiting for you</h2>
			<ul role="list" class="space-y-1">
				{#each answer as doc (doc.id)}
					<li>
						<TileRow
							icon="activity"
							title={doc.title}
							href={resolve('/(app)/documents/[id]/activity', { id: doc.id })}
						>
							{doc.changes === 1 ? '1 change waits' : `${doc.changes} changes wait`} for your answer,
							until <Moment at={doc.deadline} />
						</TileRow>
					</li>
				{/each}
				{#each settle as doc (doc.id)}
					<li>
						<TileRow
							icon="activity"
							title={doc.title}
							href={resolve('/(app)/documents/[id]/activity', { id: doc.id })}
						>
							{doc.clashes === 1 ? '1 conflict' : `${doc.clashes} conflicts`} for you to settle
						</TileRow>
					</li>
				{/each}
				{#each back as doc (doc.id)}
					<li>
						<TileRow
							icon="pencil"
							title={doc.title}
							href={resolve('/(app)/documents/[id]/activity', { id: doc.id })}
						>
							{doc.changes === 1 ? 'A change of yours' : `${doc.changes} changes of yours`} came back
							to you
						</TileRow>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section class="space-y-3" aria-labelledby="documents-heading">
		<div class="flex items-center justify-between gap-4">
			<h2 id="documents-heading" class={panelTitle}>Documents</h2>
			<a class="{ghostSm} -mr-3 [&_svg]:size-4" href={resolve('/(app)/documents')}>
				All documents <Icon name="chevron-right" />
			</a>
		</div>
		<DocumentList documents={data.documents} />
	</section>

	<section class="space-y-3" aria-labelledby="account-heading">
		<h2 id="account-heading" class={panelTitle}>Account</h2>
		<CodesLeft left={data.codesLeft} />
		<TileRow icon="person" title="Your account" href={resolve('/(app)/account')}>
			Recovery codes left: {data.codesLeft} of 10
		</TileRow>
	</section>
</div>
