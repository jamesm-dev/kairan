<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { lookOf } from '#lib/look.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import { solidLg } from '#lib/ui/styles.ts';

	/**
	 * Download one document (ADR-0015): pick a format, and for PDF, Word and a web page whether to keep
	 * Kairan's style or use the plain look. A form that GETs `/documents/<id>/download`, so the browser
	 * saves the file and stays on the page. A sheet from the bottom on a phone, in the middle from `sm`
	 * up. Opened by any button whose `popovertarget` is `id`, after it set `doc`.
	 */
	let { id, doc }: { id: string; doc: { id: string; title: string } | null } = $props();

	type Format = 'pdf' | 'docx' | 'md' | 'html';
	const FORMATS: { value: Format; name: string; line: string }[] = [
		{ value: 'pdf', name: 'PDF', line: 'To print or share as it is' },
		{ value: 'docx', name: 'Word', line: 'To edit in Word or Google Docs' },
		{ value: 'md', name: 'Markdown', line: 'Plain text, for Obsidian or any editor' },
		{ value: 'html', name: 'Web page', line: 'Opens in any browser' }
	];
	let format = $state<Format>('pdf');
	// Starts as the reader's own choice for the pages (the "Kairan style" switch).
	let styled = $derived(lookOf(page.data.look) === 'kairan');
	const plainText = $derived(format === 'md');

	let sheet: HTMLElement | undefined = $state();
	const action = $derived(doc ? resolve('/(app)/documents/[id]/download', { id: doc.id }) : '');
</script>

<div popover {id} class="sheet" aria-labelledby="{id}-heading" bind:this={sheet}>
	<form
		method="GET"
		{action}
		class="flex min-h-0 flex-1 flex-col"
		onsubmit={() => setTimeout(() => sheet?.hidePopover(), 0)}
	>
		<div class="flex flex-none items-start justify-between gap-4 px-6 pt-6 pb-2">
			<div class="min-w-0">
				<h2 id="{id}-heading" class="font-sans text-lg font-semibold">Download</h2>
				{#if doc}<p class="mt-0.5 truncate text-sm text-mute">{doc.title}</p>{/if}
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

		<div class="flex-1 space-y-7 overflow-y-auto px-6 pt-4 pb-6">
			<fieldset>
				<legend class="mb-3 font-sans text-sm font-semibold">Format</legend>
				<div class="grid gap-2 sm:grid-cols-2">
					{#each FORMATS as f (f.value)}
						<label
							class="flex cursor-pointer items-start gap-3 rounded-xl bg-soft px-4 py-3.5 ring-1 ring-transparent transition duration-150 hover:ring-line has-checked:bg-hi has-checked:ring-mute"
						>
							<input
								type="radio"
								name="format"
								value={f.value}
								bind:group={format}
								class="mt-1 size-4 flex-none accent-current"
							/>
							<span>
								<span class="block text-sm font-semibold">{f.name}</span>
								<span class="block text-xs leading-relaxed text-mute">{f.line}</span>
							</span>
						</label>
					{/each}
				</div>
			</fieldset>

			<div class="flex items-start justify-between gap-4 rounded-xl bg-soft px-4 py-3.5">
				<span class="min-w-0">
					<span id="{id}-style" class="block text-sm font-semibold">Kairan style</span>
					<span id="{id}-style-line" class="block text-xs leading-relaxed text-mute">
						{plainText
							? 'A Markdown file is plain text: it has no style.'
							: styled
								? 'Numbered steps, headings and callouts as Kairan shows them.'
								: 'The plain look: ordinary numbers, headings and borders.'}
					</span>
				</span>
				<button
					type="button"
					role="switch"
					aria-checked={styled && !plainText}
					aria-labelledby="{id}-style"
					aria-describedby="{id}-style-line"
					disabled={plainText}
					onclick={() => (styled = !styled)}
					class="relative mt-0.5 inline-flex h-6 w-11 flex-none items-center rounded-full p-0.5 transition-colors duration-150 disabled:opacity-40 {styled &&
					!plainText
						? 'bg-accent'
						: 'bg-line'}"
				>
					<span
						aria-hidden="true"
						class="size-5 rounded-full bg-paper shadow-sm transition-transform duration-150 motion-reduce:transition-none {styled &&
						!plainText
							? 'translate-x-5'
							: 'translate-x-0'}"
					></span>
				</button>
				<input type="hidden" name="look" value={styled ? 'kairan' : 'plain'} />
			</div>
		</div>

		<div class="flex-none border-t border-line px-6 py-4">
			<button type="submit" class="{solidLg} w-full" disabled={!doc}>
				<Icon name="download" />Download
			</button>
		</div>
	</form>
</div>
