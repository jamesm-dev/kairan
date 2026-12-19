<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import EditorSaved from '#lib/ui/EditorSaved.svelte';
	import { buttonSm, ghostSm, problemBox, savedBox, solidSm } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const editor = $derived(data.editor);
	const since = $derived(data.since);
	const zone = $derived(zoneOf(page.data.timeZone));
	const tidy = (words: string) => words.trimEnd();
	const chosen = (id: string) =>
		(form as { choices?: Record<string, string> } | null)?.choices?.[id];

	// A writable $derived, not a value attribute: a plain value is put back over typed text when the
	// page's script loads. What the server sent back after a refusal wins, so nothing typed is lost.
	let text = $derived(form?.text ?? editor.draft?.text ?? editor.official);

	const words =
		'whitespace-pre-wrap break-words rounded-lg bg-soft px-3 py-2 font-mono text-sm leading-relaxed';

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
		return async ({ result, update }) => {
			try {
				await update({ reset: false });
				// A refusal may be because this page is older than the saved draft: load what is saved.
				if (result.type === 'failure') await invalidateAll();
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
				This document changed after you started your draft.
				{#if since}
					"Use my draft on the new version" will keep what you changed and take the newer words
					everywhere else.
				{:else}
					Where someone else changed a part, your draft still has the older text, so submitting it
					would undo their change.
				{/if}
			</p>
			{#if since}
				<section aria-label="What changed since you started" class="space-y-2">
					<h2 class="font-medium">What changed since you started</h2>
					{#if since.since.steps.length === 0}
						<p>Only blank space or numbering changed.</p>
					{/if}
					<ul role="list" class="space-y-3">
						{#each since.since.steps as step, i (i)}
							<li class="space-y-1">
								<p class="text-sm">
									{#if step.official}
										{step.official.who}, {formatMoment(step.official.at, zone)}{step.official.why
											? `: ${step.official.why}`
											: ''}
									{:else}
										Changed by someone
									{/if}
								</p>
								{#if step.before !== null}
									<p class="text-xs font-medium text-mute">Before</p>
									<pre class={words}>{tidy(step.before)}</pre>
								{/if}
								{#if step.after !== null}
									<p class="text-xs font-medium text-mute">Now</p>
									<pre class={words}>{tidy(step.after)}</pre>
								{:else}
									<p class="text-sm">Taken out.</p>
								{/if}
							</li>
						{/each}
					</ul>
					{#if since.since.more > 0}
						<p class="text-sm">
							Showing the first {since.since.steps.length} steps; {since.since.more} more also changed.
						</p>
					{/if}
				</section>
				{#if since.clashes.length > 0}
					<section aria-label="Steps you both changed" class="space-y-3">
						<h2 class="font-medium">Steps you both changed: choose whose words to keep</h2>
						{#each since.clashes as clash (clash.id)}
							<fieldset class="space-y-2">
								<legend class="text-sm font-medium">One of these goes</legend>
								<label class="block space-y-1">
									<input
										type="radio"
										name="choice-{clash.id}"
										value="mine"
										form="editor"
										checked={chosen(clash.id) === 'mine'}
									/>
									<span class="text-sm">Keep my words</span>
									<pre class={words}>{clash.mine === null
											? 'Take this step out'
											: tidy(clash.mine)}</pre>
								</label>
								<label class="block space-y-1">
									<input
										type="radio"
										name="choice-{clash.id}"
										value="theirs"
										form="editor"
										checked={chosen(clash.id) === 'theirs'}
									/>
									<span class="text-sm">Keep the newer words</span>
									<pre class={words}>{clash.theirs === null
											? 'It was taken out'
											: tidy(clash.theirs)}</pre>
								</label>
							</fieldset>
						{/each}
					</section>
				{/if}
				{#if since.cannot}
					<p>
						Your changes cannot be put on the newer version by themselves: a step they depend on has
						changed too much. Read the current version, copy any words you want to keep, and start
						from it.
					</p>
				{/if}
			{/if}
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
			{#if !since?.cannot}
				<button
					type="submit"
					form="editor"
					formaction="?/rebase"
					disabled={pending}
					class={buttonSm}
				>
					Use my draft on the new version
				</button>
			{/if}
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
		<input type="hidden" name="savedAt" value={editor.draft?.savedAt.toISOString() ?? ''} />
		<EditorPane bind:value={text} links={editor.links} self={editor.document.id} />
	</form>
</div>
