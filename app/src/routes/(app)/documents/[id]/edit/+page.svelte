<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import EditorSaved from '#lib/ui/EditorSaved.svelte';
	import { buttonSm, ghostSm, problemBox, savedBox, solidSm } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const editor = $derived(data.editor);

	// A writable $derived, not a value attribute: a plain value is put back over typed text when the
	// page's script loads. What the server sent back after a refusal wins, so nothing typed is lost.
	let text = $derived(form?.text ?? editor.draft?.text ?? editor.official);

	let pending = $state(false);
	let formEl = $state<HTMLFormElement>();
	const submit: SubmitFunction = ({ action, cancel }) => {
		if (pending) {
			cancel();
			return;
		}
		if (action.search === '?/discard' && !confirm('Discard your draft? Its text is deleted.')) {
			cancel();
			return;
		}
		pending = true;
		// reset: false, or the box would be emptied after a save.
		return async ({ update }) => {
			try {
				await update({ reset: false });
			} finally {
				pending = false;
			}
		};
	};

	// The offer is announced through its status line and never takes the focus: a save from the text box
	// (Ctrl+S) must not turn the next Space or Enter into a Yes. Its buttons are in the page's own form,
	// so it works without script too: Yes goes to the review, No saves again and says no more.

	function onkeydown(event: KeyboardEvent) {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			formEl?.requestSubmit();
		}
	}
</script>

<svelte:head>
	<title>Edit {editor.document.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<svelte:window {onkeydown} />

<EditorBar id={editor.document.id} title={editor.document.title} current="Edit">
	{#snippet actions()}
		<span class="hidden md:inline"><EditorSaved savedAt={editor.draft?.savedAt ?? null} /></span>
		{#if editor.draft}
			<button type="submit" form="editor" formaction="?/discard" disabled={pending} class={ghostSm}>
				Discard
			</button>
		{/if}
		<button type="submit" form="editor" formaction="?/save" disabled={pending} class={buttonSm}>
			Save draft
		</button>
		<button type="submit" form="editor" formaction="?/review" disabled={pending} class={solidSm}>
			Review changes
		</button>
	{/snippet}
</EditorBar>

<h1 class="sr-only">Edit {editor.document.title}</h1>

<div class="space-y-4">
	<p class="md:hidden"><EditorSaved savedAt={editor.draft?.savedAt ?? null} /></p>

	{#if editor.stale}
		<div role="status" class="{problemBox} space-y-3">
			<p>
				This document changed after you started your draft. Where someone else changed a part, your
				draft still has the older text, so submitting it would undo their change.
			</p>
			<p>
				<a
					class="underline"
					href={resolve('/(app)/documents/[id]', { id: editor.document.id })}
					target="_blank"
					rel="noopener"
				>
					Read the current version first
				</a>, then decide.
			</p>
			<button type="submit" form="editor" formaction="?/rebase" disabled={pending} class={buttonSm}>
				Use my draft on the new version
			</button>
		</div>
	{/if}
	{#if data.revises}
		<p role="status" class={savedBox}>
			You are revising your change that waits for approval.
			{data.revises.asked
				? 'It still waits as it was. Once you send this, everyone is asked again.'
				: 'It still waits as it was, until you send this.'}
		</p>
	{/if}
	{#if form?.offer}
		<section aria-label="Ready to submit" class="{savedBox} space-y-3">
			<p role="status" class="font-medium">Submit this and raise it for approval?</p>
			<p class="flex flex-wrap gap-2">
				<button
					type="submit"
					form="editor"
					formaction="?/review"
					disabled={pending}
					class={solidSm}
				>
					Yes, review and submit
				</button>
				<button
					type="submit"
					form="editor"
					formaction="?/decline"
					disabled={pending}
					class={ghostSm}
				>
					No, keep editing
				</button>
			</p>
		</section>
	{/if}
	{#if form?.problem}
		<p role="alert" class={problemBox}>{form.problem}</p>
	{/if}

	<form
		id="editor"
		method="POST"
		action="?/save"
		use:enhance={submit}
		bind:this={formEl}
		class="space-y-4"
	>
		<input type="hidden" name="baseVersion" value={editor.document.version} />
		<EditorPane bind:value={text} links={editor.links} self={editor.document.id} />
	</form>
</div>
