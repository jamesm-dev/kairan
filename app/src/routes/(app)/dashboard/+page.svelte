<script lang="ts">
	import { resolve } from '$app/paths';
	import { keyFailureWords } from '#lib/key-failure.ts';
	import CodesLeft from '#lib/ui/CodesLeft.svelte';
	import DocumentList from '#lib/ui/DocumentList.svelte';
	import ExtraIcon from '#lib/ui/ExtraIcon.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import NoticeList from '#lib/ui/NoticeList.svelte';
	import { ghostSm, panelTitle, problemBox, solid } from '#lib/ui/styles.ts';
	import TileRow from '#lib/ui/TileRow.svelte';
	import ActivityChart from './ActivityChart.svelte';
	import GroupList from './GroupList.svelte';
	import type { PageProps } from './$types';

	/**
	 * Home: three numbers and the last two weeks at a glance, then what waits for this person, then the
	 * notices, one row a document, then the documents to open, then the account. Open space and soft tiles,
	 * like a document's page.
	 */
	let { data, form }: PageProps = $props();
	const { answer, settle, back } = $derived(data.waiting);
	const decide = $derived(data.decide);
	const news = $derived(data.notices);
	const open = $derived(resolve('/(app)/dashboard') + '?/open');

	// Everything in "Waiting for you", and the notices that need an answer: what this person has to do.
	const alerts = $derived((data.checksHeld ? 1 : 0) + (data.keyFailing ? 1 : 0));
	const waits = $derived(
		answer.length + decide.length + settle.length + back.length + alerts + news.needs.length
	);
	const hasWaiting = $derived(
		answer.length > 0 || decide.length > 0 || settle.length > 0 || back.length > 0 || alerts > 0
	);
	const hasNotices = $derived(
		news.needs.length > 0 || news.updates.length > 0 || news.otherCount > 0
	);
	const tile =
		'group flex h-full min-w-0 flex-col gap-3 rounded-2xl p-3.5 transition-[background-color,translate] duration-150 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0 sm:p-4 md:flex-row md:items-center md:gap-4';
	const tileIcon =
		'inline-flex size-9 flex-none items-center justify-center rounded-xl bg-paper text-mute [&_svg]:size-5';
</script>

<svelte:head>
	<title>Dashboard · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet number(n: number, what: string)}
	<span class="min-w-0">
		<b
			class="block font-display text-[1.75rem] leading-none font-semibold tabular-nums sm:text-3xl"
		>
			{n}
		</b>
		<span class="mt-1.5 block text-xs leading-snug text-mute sm:text-sm">{what}</span>
	</span>
{/snippet}

<div class="space-y-12">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Dashboard</h1>
		<p class="mt-3 text-mute">Welcome back, {data.account?.email}.</p>
	</div>

	{#if form?.problem}
		<p role="alert" class={problemBox}>{form.problem}</p>
	{/if}

	{#if !data.member}
		<!-- An account in no team (ADR-0044): what it can do, and how to get a team. -->
		<section class="space-y-4 rounded-2xl bg-soft p-6 sm:p-8" aria-labelledby="start-heading">
			<div class="space-y-1.5">
				<h2 id="start-heading" class={panelTitle}>Your own space</h2>
				<p class="leading-relaxed text-mute">
					You are not in a team, so your documents are for you alone: you write them, change them
					and download them yourself, and nobody else is asked, and no AI checks them. To share one,
					make a link that anyone who has it can read.
				</p>
				<p class="leading-relaxed text-mute">
					If someone sent you an invite link, open it to join their team. To have a team of your
					own, ask for access.
				</p>
			</div>
			<div class="flex flex-wrap gap-3">
				<a class={solid} href={resolve('/(app)/documents/new')}>New document</a>
				<a class={ghostSm} href={resolve('/request-access')}>Ask for access</a>
			</div>
		</section>
	{:else}
		<!-- At a glance: three numbers beside the last two weeks; on a phone, the numbers in a row above. -->
		<div class="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
			<ul
				role="list"
				aria-label="At a glance"
				class="grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-1"
			>
				<li>
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<a
						class="{tile} {waits > 0 ? 'bg-hi' : 'bg-soft hover:bg-line/60'}"
						href={hasWaiting ? '#waiting' : '#notices'}
					>
						<span aria-hidden="true" class={tileIcon}><Icon name="activity" /></span>
						{@render number(waits, waits === 1 ? 'waits for you' : 'wait for you')}
					</a>
				</li>
				<li>
					<a class="{tile} bg-soft hover:bg-line/60" href="#notices">
						<span aria-hidden="true" class={tileIcon}><ExtraIcon name="bell" /></span>
						{@render number(news.unread, news.unread === 1 ? 'new notice' : 'new notices')}
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</li>
				<li>
					<a class="{tile} bg-soft hover:bg-line/60" href={resolve('/(app)/documents')}>
						<span aria-hidden="true" class={tileIcon}><Icon name="document" /></span>
						{@render number(
							data.documents.length,
							data.documents.length === 1 ? 'document' : 'documents'
						)}
					</a>
				</li>
			</ul>
			{#if data.activity}
				<section class="rounded-3xl bg-soft px-5 py-5 sm:px-6" aria-labelledby="pulse-heading">
					<h2 id="pulse-heading" class="{panelTitle} mb-3">Your team’s last two weeks</h2>
					<ActivityChart activity={data.activity} />
				</section>
			{/if}
		</div>
	{/if}

	{#if hasWaiting}
		<section id="waiting" class="scroll-mt-6 space-y-3" aria-labelledby="waiting-heading">
			<h2 id="waiting-heading" class={panelTitle}>Waiting for you</h2>
			<ul role="list" class="space-y-1">
				{#if data.checksHeld}
					<li>
						<TileRow icon="activity" title="Checks are waiting" href={resolve('/(app)/team/costs')}>
							{data.checksHeld === 'site'
								? "Kairan's monthly limit for checks is reached"
								: "This team's monthly limit for checks is reached"}
						</TileRow>
					</li>
				{/if}
				{#if data.keyFailing}
					<li>
						<TileRow
							icon="key"
							title="Your team’s AI key is not working"
							href={resolve('/(app)/account')}
						>
							{keyFailureWords(data.keyFailing.failure)} Since <Moment at={data.keyFailing.at} />.
						</TileRow>
					</li>
				{/if}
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
				{#each decide as doc (doc.id)}
					<li>
						<TileRow
							icon="activity"
							title={doc.title}
							href={resolve('/(app)/documents/[id]/activity', { id: doc.id })}
						>
							{doc.changes === 1 ? '1 change waits' : `${doc.changes} changes wait`} for your yes or no
							as the owner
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

	{#if hasNotices}
		<section id="notices" class="scroll-mt-6 space-y-6" aria-labelledby="notices-heading">
			<h2 id="notices-heading" class={panelTitle}>
				Notices{#if news.unread > 0}
					<span class="sr-only">, </span><span class="ml-2 text-sm font-normal text-mute">
						{news.unread} new
					</span>{/if}
			</h2>
			{#if news.needs.length > 0}
				<div class="space-y-2">
					<h3 class="text-sm font-semibold text-mute">Needs you</h3>
					<NoticeList items={news.needs} label="Needs you" action={open} />
				</div>
			{/if}
			{#if news.updates.length > 0}
				<div class="space-y-2">
					<h3 class="text-sm font-semibold text-mute">On documents you work on</h3>
					<GroupList groups={news.updates} label="Updates" action={open} />
				</div>
			{/if}
			{#if news.showOthers}
				<div class="space-y-2">
					<h3 class="text-sm font-semibold text-mute">
						Older, and on other documents you can read
					</h3>
					<GroupList groups={news.others} label="On other documents" action={open} />
				</div>
			{:else if news.otherCount > 0}
				<!-- A plain link, so it works without script. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					class="-ml-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-[0.9375rem] font-semibold text-mute transition-colors duration-150 hover:bg-soft hover:text-ink [&_svg]:size-4"
					href="?others=1#notices"
					data-sveltekit-reset="false"
				>
					{news.otherCount === 1
						? 'Show 1 more document'
						: `Show ${news.otherCount} more documents`} (older notices, and ones on other documents)
					<Icon name="chevron-right" />
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/if}
		</section>
	{/if}

	{#if data.member}
		<section class="space-y-3" aria-labelledby="documents-heading">
			<div class="flex items-center justify-between gap-4">
				<h2 id="documents-heading" class={panelTitle}>Documents</h2>
				<a class="{ghostSm} -mr-3 [&_svg]:size-4" href={resolve('/(app)/documents')}>
					All documents <Icon name="chevron-right" />
				</a>
			</div>
			<DocumentList documents={data.documents} />
		</section>
	{/if}

	{#if data.own.length > 0}
		<section class="space-y-3" aria-labelledby="own-heading">
			<div class="flex items-center justify-between gap-4">
				<h2 id="own-heading" class={panelTitle}>Your own documents</h2>
				<a class="{ghostSm} -mr-3 [&_svg]:size-4" href={resolve('/(app)/documents')}>
					All documents <Icon name="chevron-right" />
				</a>
			</div>
			<DocumentList documents={data.own} />
		</section>
	{/if}

	<section class="space-y-3" aria-labelledby="account-heading">
		<h2 id="account-heading" class={panelTitle}>Account</h2>
		<CodesLeft left={data.codesLeft} />
		<TileRow icon="person" title="Your account" href={resolve('/(app)/account')}>
			Recovery codes left: {data.codesLeft} of 10
		</TileRow>
	</section>
</div>
