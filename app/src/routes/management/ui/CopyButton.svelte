<script lang="ts">
	import type { Snippet } from 'svelte';
	import { cls } from './styles.ts';

	/** Copies `text`, and reads "copied" for 1400ms. Failure says so rather than staying silent. */
	let {
		text,
		title,
		class: klass = cls.mono,
		children,
		onfail
	}: {
		text: string;
		title?: string;
		class?: string;
		children: Snippet;
		onfail?: (message: string) => void;
	} = $props();

	let copied = $state(false);
	let failure = $state('');

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			failure = '';
			setTimeout(() => (copied = false), 1400);
		} catch {
			failure = 'Could not copy to the clipboard.';
			onfail?.(failure);
		}
	}
</script>

<button
	type="button"
	class="inline-flex min-h-11 items-center gap-1 sm:min-h-0 {klass}"
	{title}
	onclick={copy}
>
	{@render children()}
	<span class="text-mute">{copied ? ' copied' : ' copy'}</span>
</button>
{#if failure}<span role="alert" class="text-red">{failure}</span>{/if}
