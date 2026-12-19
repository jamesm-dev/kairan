<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { answerWithinWords } from '#lib/rounds.ts';
	import { splitBlocks } from '#lib/documents/markdown/index.ts';
	import { formatDay, zoneOf } from '#lib/time-zone.ts';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import EditorChange from '#lib/ui/EditorChange.svelte';
	import { button, input, label, panel, panelFoot, problemBox, solid } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const doc = $derived(data.document);
	// One answer at a time. When the answer is a refusal (the draft was saved again in another tab, or the
	// document moved on), the page is loaded again, so the changes shown and the form match what is there now.
	let pending = $state(false);
	const submit: SubmitFunction = ({ cancel }) => {
		if (pending) {
			cancel();
			return;
		}
		pending = true;
		return async ({ result, update }) => {
			try {
				await update();
				if (result.type === 'failure') await invalidateAll();
			} finally {
				pending = false;
			}
		};
	};

	// A change that only moves blank lines is folded into one quiet line, not shown as a card. So are
	// steps that only got another number, unless that is all there is.
	const real = $derived(
		data.review.changes
			.map((change, i) => ({
				change,
				renumbered: data.review.renumbered[i] === true,
				replaces: data.review.replaces[i] ?? null
			}))
			.filter(({ change }) => !(change.type === 'edit' && change.layoutOnly === true))
	);
	const layoutOnly = $derived(data.review.changes.length - real.length);
	const shown = $derived(real.filter((c) => !c.renumbered));
	const zone = $derived(zoneOf(page.data.timeZone));
	const noteOf = (r: { who: string | null; at: Date | null; undoes: boolean }) => {
		const day = r.at ? formatDay(r.at, zone) : null;
		if (r.undoes)
			return `Puts back a step ${r.who ?? 'someone'} took out${day ? ` on ${day}` : ''}`;
		return r.who
			? `Replaces ${r.who}'s change${day ? ` of ${day}` : ''}`
			: 'Replaces a newer change';
	};
	const renumbered = $derived(real.length - shown.length);
	const blocks = $derived(splitBlocks(data.draftText));
	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

	// A writable $derived so typed text survives the page's script loading, and a refusal.
	let reason = $derived(form?.reason ?? '');
	const editHref = $derived(resolve('/(app)/documents/[id]/edit', { id: doc.id }));
</script>

<svelte:head>
	<title>Review changes to {doc.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<EditorBar id={doc.id} title={doc.title} editLink current="Review" />

<div class="mx-auto max-w-3xl space-y-6">
	<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">Review your changes</h1>

	{#if data.review.stale}
		<p role="status" class={problemBox}>
			This document changed after you started your draft, so it cannot be submitted yet. Go back to
			editing, read what changed, and choose whether to use your draft on the new version.
		</p>
		<a class={button} href={editHref}>Back to editing</a>
	{:else if shown.length === 0}
		<div class="{panel} space-y-3 p-5 sm:p-6">
			<p>Nothing has changed.</p>
			{#if layoutOnly > 0}
				<p class="text-sm text-mute">
					{plural(layoutOnly, 'change', 'changes')} to blank lines only
				</p>
			{/if}
			<a class={button} href={editHref}>Back to editing</a>
		</div>
	{:else}
		<ul role="list" aria-label="Changes" class="space-y-3">
			{#each shown as { change, replaces }, i (i)}
				<EditorChange
					{change}
					note={replaces ? noteOf(replaces) : ''}
					movedText={change.type === 'move' ? (blocks[change.to]?.text ?? '') : ''}
				/>
			{/each}
		</ul>
		{#if renumbered > 0}
			<p class="text-sm text-mute">
				{plural(renumbered, 'other step only gets a', 'other steps only get a')} new number
			</p>
		{/if}
		{#if layoutOnly > 0}
			<p class="text-sm text-mute">{plural(layoutOnly, 'change', 'changes')} to blank lines only</p>
		{/if}

		<form method="POST" action="?/submit" use:enhance={submit} class={panel}>
			<input type="hidden" name="baseVersion" value={data.review.baseVersion} />
			<input type="hidden" name="savedAt" value={data.review.savedAt} />
			<div class="space-y-3 px-5 pt-5 pb-5 sm:px-6">
				<div>
					<label class={label} for="reason">
						{data.waits?.revises ? 'Why are you revising it?' : 'Why are you making this change?'}
					</label>
					<textarea
						id="reason"
						name="reason"
						bind:value={reason}
						required
						maxlength="500"
						rows="3"
						class="{input} py-2"></textarea>
				</div>
				{#if data.waits}
					<p class="text-sm leading-relaxed text-mute">
						{#if !data.waits.revises}
							The people who can approve here are asked first. They have
							{answerWithinWords(data.waits.answerHours)} to agree or object, and no response counts as
							agreeing.
						{:else if data.waits.revises.asked}
							This takes the place of your change that waits. Everyone is asked again, with
							{answerWithinWords(data.waits.answerHours)} to answer.
						{:else}
							This takes the place of your change that waits to go out.
						{/if}
					</p>
				{/if}
				{#if form?.problem}
					<p role="alert" class={problemBox}>{form.problem}</p>
				{/if}
			</div>
			<div class={panelFoot}>
				<a class={button} href={editHref}>Back to editing</a>
				<button type="submit" disabled={pending} class={solid}>
					{data.waits ? 'Send for approval' : 'Submit changes'}
				</button>
			</div>
		</form>
	{/if}
</div>
