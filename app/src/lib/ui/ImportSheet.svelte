<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { browserReader, stemOf } from '#lib/documents/import/notes.ts';
	import type { BrowserRead } from '#lib/documents/import/read.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { problemBox, solidLg } from '#lib/ui/styles.ts';

	/**
	 * Import a file as a draft of a new document (ADR-0017): Word, PDF, Markdown, text or a web page, up
	 * to the size the server reads. Word files, PDFs and web pages are read into Markdown here, in the
	 * browser, and sent as that. A multipart form posting to the documents page's `?/import`, which
	 * opens the new draft on the new-document page. A sheet from the bottom on a phone, in the middle
	 * from `sm` up. Opened by any button whose `popovertarget` is `id`.
	 */
	let {
		id,
		importing,
		problem
	}: {
		id: string;
		importing: { accept: string; maxBytes: number; maxSize: string };
		problem: string | null;
	} = $props();

	const COULD_NOT_READ =
		'Kairan could not read this file here. Check your connection, then try again.';

	let sheet: HTMLElement | undefined = $state();
	let chosen = $state<{ name: string; size: number } | null>(null);
	let busy = $state(false);
	// Why this browser could not read the chosen file, until another is chosen.
	let readProblem = $state<string | null>(null);
	// A file over the limit is refused here, before it is sent.
	const tooBig = $derived(chosen !== null && chosen.size > importing.maxBytes);
	const shown = $derived(
		tooBig
			? `This file is too big. Kairan reads files up to ${importing.maxSize}: split it or remove what it does not need.`
			: (readProblem ?? problem)
	);
	const size = (bytes: number) =>
		bytes < 1024 * 1024
			? `${Math.max(1, Math.round(bytes / 1024))} KB`
			: `${(bytes / 1024 / 1024).toFixed(1)} MB`;

	// A refusal that came back without script reopens the sheet once script runs, so it is read there.
	onMount(() => {
		if (problem) sheet?.showPopover();
	});
</script>

<div popover {id} class="sheet" aria-labelledby="{id}-heading" bind:this={sheet}>
	<form
		method="POST"
		action="?/import"
		enctype="multipart/form-data"
		class="flex min-h-0 flex-1 flex-col"
		use:enhance={async ({ formData, cancel }) => {
			if (busy || tooBig) return cancel();
			busy = true;
			readProblem = null;
			// Word files, PDFs and web pages are read here, in this browser, and sent as Markdown
			// (ADR-0017): the server never opens them.
			const file = formData.get('file');
			if (file instanceof File && browserReader(file.name) !== null) {
				let read: BrowserRead | null;
				try {
					const { readInBrowser } = await import('#lib/documents/import/read.ts');
					read = await readInBrowser(file.name, new Uint8Array(await file.arrayBuffer()));
				} catch {
					// The reader did not load, or the file could not be opened: say so, and stay here.
					read = { ok: false, problem: COULD_NOT_READ };
				}
				if (read && !read.ok) {
					readProblem = read.problem;
					busy = false;
					return cancel();
				}
				if (read) {
					formData.set(
						'file',
						new File([read.markdown], `${stemOf(file.name)}.md`, { type: 'text/markdown' })
					);
					formData.set('from', read.from);
					formData.set('title', read.title ?? '');
					for (const note of read.notes) formData.append('note', note);
				}
			}
			return async ({ update }) => {
				try {
					await update();
				} finally {
					busy = false;
				}
			};
		}}
	>
		<div class="flex flex-none items-start justify-between gap-4 px-6 pt-6 pb-2">
			<div class="min-w-0">
				<h2 id="{id}-heading" class="font-sans text-lg font-semibold">Import a file</h2>
				<p class="mt-0.5 text-sm text-mute">It opens as your draft, ready to check and create.</p>
			</div>
			<button
				type="button"
				popovertarget={id}
				popovertargetaction="hide"
				aria-label="Close"
				class="relative -mt-1 -mr-2 inline-flex size-10 items-center justify-center rounded-full text-mute transition-colors duration-150 hover:bg-soft hover:text-ink [&_svg]:size-5"
			>
				<Icon name="close" />
			</button>
		</div>

		<fieldset disabled={busy} class="min-w-0 flex-1 space-y-4 overflow-y-auto px-6 pt-4 pb-6">
			<label
				class="flex cursor-pointer flex-col items-center gap-3 rounded-2xl bg-soft px-6 py-9 text-center transition-colors duration-150 hover:bg-hi has-focus-visible:ring-2 has-focus-visible:ring-line"
			>
				<span
					aria-hidden="true"
					class="inline-flex size-12 items-center justify-center rounded-full bg-panel text-mute [&_svg]:size-6"
				>
					<Icon name="upload" />
				</span>
				<span class="block">
					<span class="block font-semibold">
						{chosen ? chosen.name : 'Choose a file'}
					</span>
					<span class="mt-1 block text-sm leading-relaxed text-mute">
						{chosen
							? size(chosen.size)
							: `Word, PDF, Markdown, text or a web page, up to ${importing.maxSize}`}
					</span>
				</span>
				<input
					type="file"
					name="file"
					accept={importing.accept}
					required
					class="sr-only"
					onchange={(e) => {
						const file = e.currentTarget.files?.[0];
						chosen = file ? { name: file.name, size: file.size } : null;
						readProblem = null;
					}}
				/>
			</label>
			<p class="text-xs leading-relaxed text-mute">
				Kairan keeps the text, headings, lists, tables and links. Pictures and page layout are left
				out, and the file itself is not kept.
			</p>
			{#if shown}
				<p role="alert" class={problemBox}>{shown}</p>
			{/if}
		</fieldset>

		<div class="flex-none border-t border-line px-6 py-4">
			<button type="submit" class="{solidLg} w-full" disabled={busy || tooBig}>
				{#if busy}
					<Spinner />Reading the file…
				{:else}
					<Icon name="upload" />Import
				{/if}
			</button>
		</div>
	</form>
</div>
