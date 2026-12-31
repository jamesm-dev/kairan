<script lang="ts">
	import type { DocumentHistory } from '#lib/server/documents/history.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Moment from '#lib/ui/Moment.svelte';

	/**
	 * The latest changes to a document, a line each, in the panel beside it: who, what, when and why. Every
	 * change in full is on the activity's own page, `all`, which this leads to (ADR-0047).
	 */
	let { history, all }: { history: DocumentHistory; all: string } = $props();

	const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
</script>

<section aria-labelledby="history-heading" id="history">
	<h3
		id="history-heading"
		class="flex items-center gap-2 px-6 pt-7 pb-3 font-sans text-sm font-semibold text-mute"
	>
		Latest changes
	</h3>
	{#if history.entries.length === 0}
		<p class="px-6 text-sm text-mute">Nothing yet.</p>
	{:else}
		<ol role="list" aria-label="Latest changes, newest first" class="space-y-4 px-6">
			<!-- The server sends the latest three only (+page.server.ts). -->
			{#each history.entries as entry, e (e)}
				<li class="flex items-start gap-3">
					<Avatar name={entry.who} size="sm" />
					<div class="min-w-0 flex-1">
						<p class="text-sm leading-snug">
							<span class="font-medium">{entry.you ? 'You' : entry.who}</span>
							{lowerFirst(entry.title)}{entry.asOwner ? ', as the owner' : ''}{entry.viaAgent
								? `, via assistant '${entry.agentName ?? 'unnamed key'}'`
								: ''}
						</p>
						<p class="mt-0.5 text-xs text-mute"><Moment at={entry.at} /></p>
						{#if entry.reason}
							<p class="mt-1.5 line-clamp-2 text-sm leading-relaxed break-words text-mute">
								{entry.reason}
							</p>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
	{/if}
	<p class="px-6 pt-6 text-sm">
		<!-- `all` comes from resolve(), in the panel that gives it. -->
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a class="font-medium underline underline-offset-4" href="{all}#history"> See all activity </a>
	</p>
</section>
