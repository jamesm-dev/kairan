<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { label, softInput, softSm, solidSm, summary } from '#lib/ui/styles.ts';

	/** Writing one version of a step out of those that clash, starting from the writer's own. */
	let {
		id,
		action,
		submit,
		busy,
		words,
		refused,
		hint = 'It becomes your version, for the others to accept. People who were asked about your change are asked again.',
		children
	}: {
		id: string;
		action: string;
		submit: SubmitFunction;
		busy: boolean;
		words: string;
		/** What they wrote, when the server did not take it. */
		refused: string | undefined;
		/** What happens to it, in a sentence. */
		hint?: string;
		/** Which clash it is, as hidden fields. */
		children: Snippet;
	} = $props();

	// A writable $derived, so what is typed outlives the page's script loading, and a refusal.
	let written = $derived(refused ?? words);
</script>

<details class="open:basis-full" open={refused !== undefined}>
	<summary class="{summary} {softSm}">Write a combined version</summary>
	<form method="POST" {action} use:enhance={submit} class="space-y-3 pt-3">
		{@render children()}
		<div>
			<label class={label} for="combine-{id}">What should the step say?</label>
			<textarea
				id="combine-{id}"
				name="words"
				bind:value={written}
				required
				rows="3"
				aria-describedby="combine-hint-{id}"
				class="{softInput} py-2.5"></textarea>
		</div>
		<p id="combine-hint-{id}" class="text-xs leading-relaxed text-mute">
			{hint}
		</p>
		<button type="submit" disabled={busy} class={solidSm}>Send it</button>
	</form>
</details>
