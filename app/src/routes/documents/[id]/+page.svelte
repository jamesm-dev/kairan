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

<h1>{doc.title}</h1>
<p class="about">
	{plural(stepCount, 'step', 'steps')}.
	{plural(doc.record.entries, 'entry', 'entries')} in the record{#if doc.record.lastAt}, the last on <time
			datetime={doc.record.lastAt.toISOString()}
		>
			{day.format(doc.record.lastAt)}
		</time>{/if}.
</p>

{#each groups as group (group.heading?.id ?? 'top')}
	<section>
		{#if group.heading}<h2>{group.heading.text}</h2>{/if}
		{#if group.steps.length > 0}
			<!-- Safari stops calling it a list once the markers are hidden, unless told. -->
			<ol role="list" start={group.firstNumber}>
				{#each group.steps as step, i (step.id)}
					<li>
						<span class="number">{group.firstNumber + i}</span>
						<span>{step.text}</span>
					</li>
				{/each}
			</ol>
		{/if}
	</section>
{:else}
	<p>This document has no steps yet.</p>
{/each}

<style>
	h1 {
		font-size: clamp(2.25rem, 8vw, 3.5rem);
		letter-spacing: -0.02em;
	}
	.about {
		margin: 1rem 0 0;
		color: var(--mute);
	}
	section {
		margin-top: 2.5rem;
	}
	h2 {
		font-size: 1.375rem;
		margin-bottom: 0.75rem;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: 1px solid var(--line);
	}
	li {
		display: grid;
		grid-template-columns: 2rem 1fr;
		gap: 0.875rem;
		align-items: baseline;
		padding: 0.875rem 0;
		border-bottom: 1px solid var(--line);
	}
	.number {
		font: 700 0.9375rem/1.75rem var(--font-display);
		text-align: center;
		color: var(--on-mint);
		background: var(--mint);
		border-radius: 0.5rem;
		font-variant-numeric: tabular-nums;
	}
</style>
