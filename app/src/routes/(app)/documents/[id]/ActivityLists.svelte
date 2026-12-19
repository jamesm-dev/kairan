<script lang="ts">
	import { page } from '$app/state';
	import type { DocumentHistory } from '#lib/server/documents/history.ts';
	import type { ChecksShown } from '#lib/server/findings/shown.ts';
	import type { DocumentPending } from '#lib/server/rounds/pending.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import { problemBox } from '#lib/ui/styles.ts';
	import Answers from './Answers.svelte';
	import type { Parts } from './parts.ts';
	import { type FormAnswer } from './forms.svelte.ts';
	import Pending from './Pending.svelte';
	import Saved from './Saved.svelte';
	import Steps from './Steps.svelte';

	/**
	 * What waits, what clashes and what changed (ADR-0018), the same in the panel beside a document and on
	 * the activity's own page. Pending and Conflicts are where people answer; History only reads: it comes
	 * from the record, each change shown old against new. `base` is the page it is on, which its links to older
	 * changes lead back to.
	 */
	let {
		history,
		pending,
		checks,
		parts,
		base,
		fullPage = false
	}: {
		history: DocumentHistory;
		pending: DocumentPending;
		checks: ChecksShown;
		parts: Parts;
		base: string;
		fullPage?: boolean;
	} = $props();

	// In the panel, under its own title and inside its edges; on a page of its own, straight under the h1.
	const heading = $derived(fullPage ? 'h2' : 'h3');
	const pad = $derived(fullPage ? '' : 'px-6');

	const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

	// The answer to the last clash, when that was the last one and it is gone: Conflicts is not loaded then.
	const form = $derived(page.form as FormAnswer);
	const newest = $derived(!page.url.searchParams.has('older'));

	const sectionTitle = $derived(
		`flex items-center gap-2 ${pad} pt-7 pb-3 font-sans text-sm font-semibold text-mute`
	);
	const count = 'rounded-md bg-soft px-1.5 py-0.5 text-xs font-medium text-mute';
</script>

<section aria-labelledby="pending-heading">
	<svelte:element this={heading} id="pending-heading" class={sectionTitle}>
		Pending <span class={count}>{pending.count}</span>
		{#if pending.forYou > 0}
			<span class="text-xs font-medium text-ink">
				{pending.forYou === 1 ? '1 waits' : `${pending.forYou} wait`} for your answer
			</span>
		{/if}
	</svelte:element>
	<Pending {pending} {pad} {checks} {parts} />
</section>

<section aria-labelledby="conflicts-heading">
	<svelte:element this={heading} id="conflicts-heading" class={sectionTitle}>
		Conflicts <span class={count}>{pending.clashCount}</span>
		{#if pending.clashesForYou > 0}
			<span class="text-xs font-medium text-ink">
				{pending.clashesForYou === 1 ? '1 waits' : `${pending.clashesForYou} wait`} for you
			</span>
		{/if}
	</svelte:element>
	{#if parts.Conflicts}
		<parts.Conflicts {pending} {pad} {parts} />
	{:else}
		{#if form?.where?.startsWith('clash:')}
			<div class="{pad} pb-5">
				{#if form.problem}
					<p role="alert" class={problemBox}>{form.problem}</p>
				{:else if form.saved}
					<Saved {form} gone />
				{/if}
			</div>
		{/if}
		<p class="{pad} text-sm leading-relaxed text-mute">No clashes.</p>
	{/if}
</section>

<section aria-labelledby="history-heading" id="history">
	<svelte:element this={heading} id="history-heading" class={sectionTitle}>History</svelte:element>
	{#if !newest}
		<p class="{pad} pb-3 text-sm">
			<!-- `base` comes from resolve(), in the page this is on. -->
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
			<a class="underline underline-offset-4" href="{base}#history">Back to the newest</a>
		</p>
	{/if}
	{#if history.entries.length === 0}
		<p class="{pad} text-sm text-mute">Nothing yet.</p>
	{:else}
		<ol role="list" aria-label="Changes, newest first" class="space-y-7 {pad}">
			{#each history.entries as entry, e (e)}
				<li class="space-y-3">
					<div class="flex items-start gap-3">
						<Avatar name={entry.who} size="sm" />
						<div class="min-w-0 flex-1">
							<p class="text-sm leading-snug">
								<span class="font-medium">{entry.you ? 'You' : entry.who}</span>
								{lowerFirst(entry.title)}{entry.asOwner ? ', as the owner' : ''}{entry.viaAgent
									? `, via assistant '${entry.agentName ?? 'unnamed key'}'`
									: ''}
							</p>
							<p class="mt-0.5 text-xs text-mute">
								<Moment at={entry.at} />
							</p>
						</div>
					</div>
					{#if entry.check}
						<p class="text-xs text-mute">{entry.check}</p>
					{/if}
					{#if entry.evidence}
						<p class="text-xs leading-relaxed break-words text-mute">
							What you told it: “{entry.evidence}”
						</p>
					{/if}
					{#if entry.reason}
						<p class="rounded-lg bg-soft px-3.5 py-2.5 text-sm leading-relaxed">
							{entry.reason}
						</p>
					{/if}
					{#if entry.notes.length > 0}
						<ul role="list" class="space-y-1 text-sm text-mute">
							{#each entry.notes as note, i (i)}<li>{note}</li>{/each}
						</ul>
					{/if}
					<Steps steps={entry.steps} more={entry.more} renumbered={entry.renumbered} />
					{#if entry.answers}<Answers answers={entry.answers} settled />{/if}
				</li>
			{/each}
		</ol>
		{#if history.older !== null}
			<p class="{pad} pt-7 text-sm">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a class="underline underline-offset-4" href="{base}?older={history.older}#history">
					Older changes
				</a>
			</p>
		{/if}
	{/if}
</section>
