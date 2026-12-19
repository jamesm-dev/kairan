<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { savedBox } from '#lib/ui/styles.ts';
	import type { FormAnswer } from './forms.svelte.ts';

	/**
	 * What a saved answer says. Usually "Saved." (or "Settled." once the clash has gone); but a proposal
	 * settles nothing, and an official line's editor who answers gets a private draft (ADR-0032): say so.
	 */
	let { form, gone = false }: { form: FormAnswer; gone?: boolean } = $props();
	const draft = $derived(resolve('/(app)/documents/[id]/edit', { id: page.params.id ?? '' }));
</script>

<p role="status" class={savedBox}>
	{#if form?.proposed}
		Your version is now in your change. Everyone is asked about it again, and the checker looks at
		it afresh.
	{:else if form?.draft}
		{gone ? 'Settled.' : 'Saved.'} A private draft is open.
		<a class="underline underline-offset-4" href={draft}>Open your draft</a>. The official line has
		not changed.
	{:else}
		{gone ? 'Settled.' : 'Saved.'}
	{/if}
</p>
