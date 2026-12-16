<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { PendingChange } from '#lib/server/rounds/pending.ts';
	import { label, softInput, softSm, solidSm, summary } from '#lib/ui/styles.ts';

	/** Agreeing to a waiting change or objecting to it, for someone who was asked. Either can change until it closes. */
	let {
		change,
		yours,
		action,
		submit,
		busy,
		refused
	}: {
		change: PendingChange;
		yours: NonNullable<PendingChange['yours']>;
		action: string;
		submit: SubmitFunction;
		busy: boolean;
		/** The reason they typed, when the server did not take it. */
		refused: string | undefined;
	} = $props();

	// A writable $derived, so what is typed outlives the page's script loading, and a refusal.
	let reason = $derived(refused ?? yours.reason ?? '');
</script>

{#snippet about(answer: 'agree' | 'object')}
	<input type="hidden" name="change" value={change.id} />
	<input type="hidden" name="revision" value={change.revision} />
	<input type="hidden" name="answer" value={answer} />
{/snippet}

<div class="flex flex-wrap items-start gap-2">
	{#if yours.answer !== 'agree'}
		<form method="POST" {action} use:enhance={submit}>
			{@render about('agree')}
			<button type="submit" disabled={busy} class={yours.answer === null ? solidSm : softSm}>
				{yours.answer === null ? 'Agree' : 'Agree after all'}
			</button>
		</form>
	{/if}
	<details class="open:basis-full" open={refused !== undefined}>
		<summary class="{summary} {softSm}">
			{yours.answer === null
				? 'Object'
				: yours.answer === 'agree'
					? 'Object after all'
					: 'Change your reason'}
		</summary>
		<form method="POST" {action} use:enhance={submit} class="space-y-3 pt-3">
			{@render about('object')}
			<div>
				<label class={label} for="object-{change.id}">Why do you object?</label>
				<textarea
					id="object-{change.id}"
					name="reason"
					bind:value={reason}
					required
					maxlength="500"
					rows="3"
					class="{softInput} py-2.5"></textarea>
			</div>
			<button type="submit" disabled={busy} class={solidSm}>Send objection</button>
		</form>
	</details>
</div>
