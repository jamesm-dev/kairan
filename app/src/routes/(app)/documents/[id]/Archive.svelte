<script lang="ts">
	import { enhance } from '$app/forms';
	import Day from '#lib/ui/Day.svelte';
	import { buttonSm, input, label, problemBox, solidSm } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';

	type Answer = { where?: string; problem?: string; saved?: boolean } | null;

	/**
	 * Archiving, for someone holding doc:delete: a plain "Archive" with an optional reason, which takes
	 * the document out of every list and closes it to changes. An archived document shows a note to
	 * everyone who can read it, and those holding doc:delete can bring it back. What the document may
	 * do is decided by the server; this only asks.
	 */
	let {
		archivedAt,
		canDelete,
		form
	}: { archivedAt: Date | null; canDelete: boolean; form: Answer | undefined } = $props();
	const { submit, ...busy } = oneAtATime();
	const problem = $derived(
		form?.problem && (form.where === 'archive' || form.where === 'restore') ? form.problem : null
	);
</script>

{#if archivedAt}
	<section
		aria-labelledby="archived-heading"
		class="mb-6 space-y-3 rounded-2xl bg-soft px-5 py-4 sm:px-6"
	>
		<h2 id="archived-heading" class="font-sans text-base font-semibold">Archived</h2>
		<p class="text-sm text-mute">
			This document was archived on <Day at={archivedAt} />. It is in no list and its text cannot be
			changed, but it can still be read, and its History is kept.
		</p>
		{#if problem}<p role="alert" class={problemBox}>{problem}</p>{/if}
		{#if canDelete}
			<form method="POST" action="?/restore" use:enhance={submit} class="space-y-3">
				<div>
					<label class={label} for="restore-reason">Why bring it back? (optional)</label>
					<input
						id="restore-reason"
						class={input}
						name="reason"
						maxlength="500"
						autocomplete="off"
					/>
				</div>
				<button class={solidSm} type="submit" disabled={busy.pending}>Restore</button>
			</form>
		{/if}
	</section>
{:else if canDelete}
	<details open={problem !== null} class="mb-6 rounded-2xl border border-line px-5 py-3 sm:px-6">
		<summary class="cursor-pointer text-sm font-medium">Archive this document</summary>
		<form method="POST" action="?/archive" use:enhance={submit} class="mt-3 space-y-3">
			<p class="text-sm text-mute">
				It leaves every list and its text cannot be changed, but it keeps its History and can be
				brought back.
			</p>
			{#if problem}<p role="alert" class={problemBox}>{problem}</p>{/if}
			<div>
				<label class={label} for="archive-reason">Why? (optional)</label>
				<input id="archive-reason" class={input} name="reason" maxlength="500" autocomplete="off" />
			</div>
			<button class={buttonSm} type="submit" disabled={busy.pending}>Archive</button>
		</form>
	</details>
{/if}
