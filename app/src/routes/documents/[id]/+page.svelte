<script lang="ts">
	import { onMount } from 'svelte';
	import { groupSections } from '#lib/documents/groups.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const doc = $derived(data.document);
	const groups = $derived(groupSections(doc.sections));
	const stepCount = $derived(doc.sections.filter((s) => s.kind === 'step').length);

	// The server does not know the reader's time zone, so it writes the date in UTC. The browser then
	// corrects it, which can move it by a day.
	let timeZone = $state<string | undefined>('UTC');
	onMount(() => (timeZone = undefined));
	const day = $derived(new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone }));
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

<svelte:head>
	<title>{doc.title} · Kairan</title>
</svelte:head>

<div class="mx-auto max-w-[44rem] px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	<h1 class="text-[clamp(2.25rem,8vw,3.5rem)] tracking-[-0.02em]">{doc.title}</h1>
	<p class="mt-4 text-mute">
		{plural(stepCount, 'step', 'steps')}.
		{plural(doc.record.entries, 'entry', 'entries')} in the record{#if doc.record.lastAt}, the last
			on <time datetime={doc.record.lastAt.toISOString()}>
				{day.format(doc.record.lastAt)}
			</time>{/if}.
	</p>

	{#each groups as group (group.heading?.id ?? 'top')}
		<section class="mt-10">
			{#if group.heading}<h2 class="mb-3 text-[1.375rem]">{group.heading.text}</h2>{/if}
			{#if group.steps.length > 0}
				<!-- Safari stops calling it a list once the markers are hidden, unless told. -->
				<ol role="list" start={group.firstNumber} class="border-t border-line">
					{#each group.steps as step, i (step.id)}
						<li
							class="grid grid-cols-[2rem_1fr] items-baseline gap-3.5 border-b border-line py-3.5"
						>
							<span
								class="rounded-lg bg-mint text-center font-display text-[0.9375rem]/7 font-bold text-black tabular-nums"
							>
								{group.firstNumber + i}
							</span>
							<span>{step.text}</span>
						</li>
					{/each}
				</ol>
			{/if}
		</section>
	{:else}
		<p class="mt-10">This document has no steps yet.</p>
	{/each}
</div>
