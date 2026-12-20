<script lang="ts">
	import { resolve } from '$app/paths';
	import Day from '#lib/ui/Day.svelte';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import {
		buttonSm,
		input,
		label,
		panel,
		problemBox,
		savedBox,
		selectSm,
		solidSm
	} from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const fresh = $derived(data.fresh);
	const confirmable = $derived(fresh.sections.filter((s) => s.mayConfirm));
	const ago = (days: number) =>
		days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
	const words = (days: number) => (days === 1 ? '1 day' : `${days} days`);
</script>

<svelte:head>
	<title>Freshness of {fresh.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<EditorBar id={fresh.id} title={fresh.title} current="Freshness">
	{#snippet actions()}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]', { id: fresh.id })}>Open document</a>
	{/snippet}
</EditorBar>

<div class="space-y-8">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Is it still right?</h1>
		<p class="mt-3 text-mute">
			{fresh.title}. Each step is looked at again after {words(fresh.freshDays)} without a change or a
			confirmation.
		</p>
	</div>

	{#if form?.where === 'confirm' && form.saved}
		<p class={savedBox} role="status">Confirmed. The clock for those steps starts again.</p>
	{:else if form?.where === 'confirm' && form.problem}
		<p class={problemBox} role="alert">{form.problem}</p>
	{/if}

	{#if fresh.sections.length === 0}
		<p class="text-mute">Nothing here is past its time. Every step was looked at recently.</p>
	{:else}
		<form method="POST" action="?/confirm" class="space-y-6" aria-label="Confirm steps">
			<ul class="divide-y divide-line {panel}">
				{#each fresh.sections as s (s.id)}
					<li class="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-4 sm:px-7">
						{#if s.mayConfirm}
							<input
								type="checkbox"
								name="section"
								value={s.id}
								id="s-{s.id}"
								class="mt-1 size-5"
								aria-labelledby="t-{s.id}"
							/>
						{/if}
						<div class="min-w-0 flex-1">
							<p id="t-{s.id}" class="break-words whitespace-pre-wrap">{s.text}</p>
							<p class="mt-1 text-sm text-mute">
								Last looked at <Day at={s.reviewedAt} /> ({ago(s.days)}).
								{#if s.asked}
									{s.asked.you ? 'You were' : `${s.asked.label} was`} asked on
									<Day at={s.asked.at} />.
								{/if}
							</p>
						</div>
					</li>
				{/each}
			</ul>

			{#if confirmable.length > 0}
				<div>
					<label class={label} for="note">A note for the record (optional)</label>
					<textarea id="note" name="note" rows="2" maxlength="500" class={input}></textarea>
				</div>
				<div class="flex flex-wrap items-center gap-3">
					<button class={solidSm} type="submit">Confirm the ticked steps are still right</button>
					{#if fresh.mayEdit}
						<a class={buttonSm} href={resolve('/(app)/documents/[id]/edit', { id: fresh.id })}>
							Update it in my draft
						</a>
					{/if}
				</div>
			{:else}
				<p class="text-sm text-mute">
					Only the person asked, or someone who can edit, confirms a step.
				</p>
			{/if}
		</form>
	{/if}

	{#if fresh.maySetWindow}
		<form method="POST" action="?/window" class="space-y-3" aria-label="Freshness window">
			<h2 class="font-sans text-base font-semibold">How long a step stays fresh</h2>
			{#if form?.where === 'window' && form.saved}
				<p class={savedBox} role="status">The time is saved.</p>
			{:else if form?.where === 'window' && form.problem}
				<p class={problemBox} role="alert">{form.problem}</p>
			{/if}
			<div class="flex flex-wrap items-center gap-3">
				<label class="text-sm" for="days">Ask again after</label>
				<select id="days" name="days" class={selectSm}>
					{#each fresh.windows as days (days)}
						<option value={days} selected={days === fresh.freshDays}>{words(days)}</option>
					{/each}
				</select>
				<button class={buttonSm} type="submit">Save</button>
			</div>
		</form>
	{/if}
</div>
