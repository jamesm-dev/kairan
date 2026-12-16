<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import { beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { OwnerEditor } from '#lib/server/editor/owner.ts';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import FloatingBar from '#lib/ui/FloatingBar.svelte';
	import { buttonLg, ghostLg, input, label, problemBox, solidLg } from '#lib/ui/styles.ts';

	/**
	 * The team owner's editing in place (ADR-0018): the document's text as a box, where the text was.
	 * Saving makes it official at once. The buttons float at the bottom, as where a document is made.
	 */
	let {
		id,
		title,
		editor,
		refused,
		draft
	}: {
		id: string;
		title: string;
		editor: OwnerEditor;
		/** What the server sent back when it did not save: everything typed, and why. */
		refused:
			| { text: string; reason: string; problem: string; version: number; movedOn: boolean }
			| undefined;
		/** Whether they may also write a private draft here, and whether they have one. */
		draft: 'none' | 'may' | 'has';
	} = $props();

	let preview = $state(false);
	let saving = $state(false);
	let mounted = $state(false);
	onMount(() => (mounted = true));

	// Taken once, when editing starts. The page's data can load again while someone types (another form
	// on it, a change by someone else): that must never replace their words, nor move the version they
	// started from, which is how the server notices that the document moved on.
	const opened = untrack(() => editor.text);
	let text = $state(untrack(() => refused?.text ?? editor.text));
	let reason = $state(untrack(() => refused?.reason ?? ''));
	let version = $state(untrack(() => refused?.version ?? editor.version));

	// Why the last Save was refused, kept until the next one. The page holds one answer for all its forms:
	// sharing the document in between would take the warning away, and the next Save goes over the change
	// it warns about.
	let warning = $state(untrack(() => refused));
	$effect(() => {
		if (refused) warning = refused;
	});

	let formEl = $state<HTMLFormElement>();
	const submit: SubmitFunction = ({ cancel }) => {
		if (saving) {
			cancel();
			return;
		}
		saving = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'failure' && typeof result.data?.version === 'number')
					version = result.data.version;
				await update({ reset: false });
			} finally {
				saving = false;
			}
		};
	};

	// Nothing is saved until Save is pressed, so leaving with words typed asks first.
	beforeNavigate((nav) => {
		if (saving || text === opened) return;
		// Leaving the site: the browser asks in its own words.
		if (nav.willUnload || !confirm('Leave without saving? What you typed is lost.')) nav.cancel();
	});

	function onkeydown(event: KeyboardEvent) {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			formEl?.requestSubmit();
		}
	}
</script>

<svelte:window {onkeydown} />

<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">{title}</h1>
<p class="mt-3 py-2 text-mute">
	You are editing this document as the team's owner. Saving makes it official at once, and History
	shows what you changed.
	{#if draft !== 'none'}
		<a
			class="underline underline-offset-4 hover:text-ink"
			href={resolve('/(app)/documents/[id]/edit', { id })}
		>
			{draft === 'has' ? 'Continue your draft instead' : 'Write a draft instead'}
		</a>
	{/if}
</p>

<form
	method="POST"
	action="?edit&/edit"
	use:enhance={submit}
	bind:this={formEl}
	class="mt-6 space-y-5"
>
	<input type="hidden" name="baseVersion" value={version} />
	<div>
		<label class={label} for="owner-reason">
			Why are you making this change? <span class="font-normal text-mute">(optional)</span>
		</label>
		<input
			id="owner-reason"
			name="reason"
			type="text"
			maxlength="500"
			autocomplete="off"
			bind:value={reason}
			class={input}
		/>
	</div>
	<EditorPane bind:value={text} bind:preview links={editor.links} self={id} single />
	<FloatingBar>
		{#snippet above()}
			{#if warning}
				<div role="alert" class="{problemBox} space-y-1">
					<p>{warning.problem}</p>
					{#if warning.movedOn}
						<p>
							<a
								class="underline"
								href={resolve('/(app)/documents/[id]', { id })}
								target="_blank"
								rel="noopener"
							>
								Read the current version first
							</a>, then decide.
						</p>
					{/if}
				</div>
			{/if}
		{/snippet}
		{#snippet left()}
			{#if mounted}
				<button type="button" class={buttonLg} onclick={() => (preview = !preview)}>
					{preview ? 'Write' : 'Preview'}
				</button>
			{/if}
			<!-- Only Save keeps the words, so it says when there are some to keep. -->
			<span role="status" class="truncate text-sm text-mute">
				{#if mounted && text !== opened}{saving ? 'Saving…' : 'Not saved yet'}{/if}
			</span>
		{/snippet}
		{#snippet right()}
			<a class={ghostLg} href={resolve('/(app)/documents/[id]', { id })}>Close</a>
			<button type="submit" disabled={saving} class={solidLg}>Save</button>
		{/snippet}
	</FloatingBar>
</form>
