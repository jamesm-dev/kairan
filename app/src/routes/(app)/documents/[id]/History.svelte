<script lang="ts">
	import { page } from '$app/state';
	import type { DocumentHistory } from '#lib/server/documents/history.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import Answers from './Answers.svelte';
	import Steps from './Steps.svelte';

	/**
	 * Every change to a document, newest first, each old against new, from the record (ADR-0018): on the
	 * activity's own page, which is the only page that loads it (ADR-0047). History only reads. `base` is the
	 * page, which its links to older changes lead back to.
	 */
	let { history, base }: { history: DocumentHistory; base: string } = $props();

	const newest = $derived(!page.url.searchParams.has('older'));
	const pad = '';
	const sectionTitle = `flex items-center gap-2 ${pad} pt-7 pb-3 font-sans text-sm font-semibold text-mute`;

	const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
</script>

<section aria-labelledby="history-heading" id="history">
	<h2 id="history-heading" class={sectionTitle}>History</h2>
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
