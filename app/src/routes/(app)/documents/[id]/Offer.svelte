<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import { checkerName } from '#lib/clashes.ts';
	import { badge, ghostSm, problemBox, savedBox, softSm, solidSm } from '#lib/ui/styles.ts';
	import type { FormAnswer } from './forms.svelte.ts';

	/**
	 * Words the checker suggests (TSK-DD3D4E, TSK-E37F0A): shown as plain text, marked as the checker's own,
	 * for the person it was made for to take, change or leave. Taking or changing a suggestion for an official
	 * line or for the whole document opens their private draft, never the official text: `draft`.
	 */
	let {
		id,
		words,
		practice,
		heading,
		draft = false,
		action,
		submit,
		busy
	}: {
		id: string;
		words: string;
		practice: boolean;
		heading: string;
		draft?: boolean;
		action: (name: string) => string;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	const form = $derived(page.form as FormAnswer);
	const mine = $derived(form?.where === `suggestion:${id}`);
</script>

<div class="space-y-2.5 rounded-lg border border-line px-3.5 py-3" data-offer={id}>
	<p class="flex flex-wrap items-center gap-2 text-xs font-medium text-mute">
		{heading}
		{#if practice}<span class={badge}>practice</span>{/if}
	</p>
	<p class="text-sm leading-relaxed break-words whitespace-pre-line">{words}</p>
	<p class="text-xs text-mute">Suggested by the {checkerName(practice ? 'practice' : 'claude')}.</p>
	<div class="flex flex-wrap gap-2">
		<form method="POST" action={action('takeSuggestion')} use:enhance={submit}>
			<input type="hidden" name="suggestion" value={id} />
			{#if draft}<input type="hidden" name="draft" value="1" />{/if}
			<button type="submit" disabled={busy} class={solidSm}>
				{draft ? 'Take it as my draft' : 'Take it'}
			</button>
		</form>
		<form method="POST" action={action('editSuggestion')} use:enhance={submit}>
			<input type="hidden" name="suggestion" value={id} />
			<button type="submit" disabled={busy} class={softSm}>Edit it first</button>
		</form>
		<form method="POST" action={action('ignoreSuggestion')} use:enhance={submit}>
			<input type="hidden" name="suggestion" value={id} />
			<button type="submit" disabled={busy} class={ghostSm}>Ignore it</button>
		</form>
	</div>
	{#if mine}
		{#if form?.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form?.saved}
			<p role="status" class={savedBox}>Saved.</p>
		{/if}
	{/if}
</div>
