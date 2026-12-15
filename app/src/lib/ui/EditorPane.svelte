<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		continueList,
		format,
		indentItems,
		linkOnPaste,
		linkQuery,
		pickLink,
		suggest,
		type Action,
		type Edit
	} from '#lib/documents/markdown/format.ts';
	import { render } from '#lib/documents/markdown/index.ts';
	import type { LinkTarget } from '#lib/server/editor/index.ts';
	import { caretAt } from '#lib/ui/caret.ts';
	import Icon, { type IconName } from '#lib/ui/Icon.svelte';
	import LookSwitch from '#lib/ui/LookSwitch.svelte';
	import MarkdownBody from '#lib/ui/MarkdownBody.svelte';
	import { panel } from '#lib/ui/styles.ts';

	/**
	 * The Markdown box and its live preview. From `lg` up they stand side by side; below it a Write /
	 * Preview switch chooses one. Without script only the box shows on a phone, and the form posts what
	 * is in it. The preview is made in the browser by render(), the same function that shows the saved
	 * document, with `[[Title]]` resolved against the documents this person can read.
	 *
	 * With `single`, one column the width of a document instead, and the page's own button sets
	 * `preview`: the box, or the document as it will look.
	 *
	 * With script the box also has a toolbar and shortcuts (headings, bold, italics, lists, links), and
	 * typing `[[` suggests the documents this person can read. Each change is typed into the box as one
	 * edit, so the browser's undo takes it back.
	 */
	let {
		value = $bindable(),
		links = [],
		self,
		id = 'markdown',
		single = false,
		preview = $bindable(false)
	}: {
		value: string;
		single?: boolean;
		preview?: boolean;
		links?: LinkTarget[];
		/** The document being edited, left out of the suggestions. */
		self?: string;
		id?: string;
	} = $props();

	let mounted = $state(false);
	let mac = $state(false);
	let tab = $state<'write' | 'preview'>('write');
	// What shows where only one of the two fits: the page's choice in one column, the switch's otherwise.
	const showing = $derived(single ? (preview ? 'preview' : 'write') : tab);
	onMount(() => {
		mounted = true;
		mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
	});

	const byTitle = $derived(new Map(links.map((l) => [l.title.toLowerCase(), l])));
	const html = $derived(
		render(value, {
			resolveLink: (title) => {
				const found = byTitle.get(title.trim().toLowerCase());
				return found
					? { href: resolve('/(app)/documents/[id]', { id: found.id }), title: found.title }
					: null;
			}
		})
	);

	let box: HTMLTextAreaElement | undefined = $state();

	/** Types an edit into the box: one step for the browser's undo, and `bind:value` hears it. */
	function apply(edit: Edit) {
		if (!box) return;
		const before = box.value;
		const wanted = before.slice(0, edit.from) + edit.insert + before.slice(edit.to);
		let { from, to, insert } = edit;
		// Safari's "smart delete" also takes the line break beside a deleted selection. Retyping the
		// character next to it keeps the deletion exact.
		if (insert === '' && from > 0) insert = before[--from]!;
		else if (insert === '' && to < before.length) insert = before[to++]!;
		box.focus();
		box.setSelectionRange(from, to);
		// The only way to change a text area that its undo history keeps. Where a browser lacks it, or
		// changes more than asked, the text is set exactly, without the undo step.
		const typed = insert !== '' && document.execCommand('insertText', false, insert);
		if (!typed || box.value !== wanted) {
			box.value = wanted;
			box.dispatchEvent(new Event('input', { bubbles: true }));
		}
		box.setSelectionRange(...edit.select);
		look();
	}

	function act(action: Action) {
		if (!box) return;
		apply(format(box.value, box.selectionStart, box.selectionEnd, action));
	}

	// ---- The toolbar ----

	type Tool = { action: Action; icon: IconName; label: string; key?: string };
	const TOOLS: Tool[][] = [
		[{ action: 'heading', icon: 'heading', label: 'Heading' }],
		[
			{ action: 'bold', icon: 'bold', label: 'Bold', key: 'B' },
			{ action: 'italic', icon: 'italic', label: 'Italic', key: 'I' }
		],
		[
			{ action: 'bullets', icon: 'bullets', label: 'Bulleted list' },
			{ action: 'numbers', icon: 'numbers', label: 'Numbered steps' }
		],
		[
			{ action: 'link', icon: 'link', label: 'Link', key: 'K' },
			{ action: 'document', icon: 'document-link', label: 'Link to a document' }
		]
	];
	const flat = TOOLS.flat();
	// One stop for Tab; the arrow keys move along the toolbar.
	let focused = $state(0);
	let toolbar: HTMLElement | undefined = $state();
	function moveIn(event: KeyboardEvent) {
		const step =
			event.key === 'ArrowRight'
				? 1
				: event.key === 'ArrowLeft'
					? -1
					: event.key === 'Home'
						? 0
						: null;
		const to =
			event.key === 'End'
				? flat.length - 1
				: step === 0
					? 0
					: step === null
						? null
						: (focused + step + flat.length) % flat.length;
		if (to === null) return;
		event.preventDefault();
		focused = to;
		toolbar?.querySelectorAll<HTMLButtonElement>('button')[to]?.focus();
	}
	const keys = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);

	// ---- [[ suggestions ----

	const listId = $derived(`${id}-documents`);
	const targets = $derived(links.filter((l) => l.id !== self));
	let typing = $state<{ start: number; query: string } | null>(null);
	/** Where the `[[` that Escape closed starts: its list stays shut until another `[[`. */
	let shut = $state<number | null>(null);
	let picked = $state(0);
	const open = $derived(mounted && typing !== null && typing.start !== shut);
	const options = $derived(typing ? suggest(targets, typing.query) : []);

	/** Reads the `[[` before the caret, if any, after anything that may have moved it. */
	function look() {
		if (!box || box.selectionStart !== box.selectionEnd) {
			typing = null;
			return;
		}
		const next = linkQuery(box.value, box.selectionStart);
		if (next?.start !== typing?.start || next?.query !== typing?.query) picked = 0;
		typing = next;
		if (next === null || next.start !== shut) shut = null;
	}

	function choose(target: LinkTarget) {
		if (!box || !typing) return;
		apply(pickLink(box.value, typing.start, box.selectionStart, target.title));
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (open && options.length > 0) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				const step = event.key === 'ArrowDown' ? 1 : -1;
				picked = (picked + step + options.length) % options.length;
				return;
			}
			if (event.key === 'Enter' || event.key === 'Tab') {
				event.preventDefault();
				choose(options[picked]!);
				return;
			}
		}
		if (open && event.key === 'Escape') {
			event.preventDefault();
			shut = typing!.start;
			return;
		}
		const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
		// Lists keep going: Enter starts the next item (or ends an empty one), Tab and Shift+Tab move an
		// item in and out. Anywhere else the keys do what they always do; Tab still leaves the box.
		if (plain && !event.shiftKey && event.key === 'Enter' && box) {
			const next = continueList(box.value, box.selectionStart);
			if (next && box.selectionStart === box.selectionEnd) {
				event.preventDefault();
				apply(next);
				return;
			}
		}
		if (plain && event.key === 'Tab' && box) {
			const moved = indentItems(box.value, box.selectionStart, box.selectionEnd, event.shiftKey);
			if (moved) {
				event.preventDefault();
				apply(moved);
				return;
			}
		}
		if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
			const key = event.key.toLowerCase();
			const action = key === 'b' ? 'bold' : key === 'i' ? 'italic' : key === 'k' ? 'link' : null;
			if (action) {
				event.preventDefault();
				act(action);
			}
		}
	}

	/** A web address pasted over chosen words links them. */
	function onpaste(event: ClipboardEvent) {
		if (!box) return;
		const pasted = event.clipboardData?.getData('text/plain') ?? '';
		const linked = linkOnPaste(box.value, box.selectionStart, box.selectionEnd, pasted);
		if (!linked) return;
		event.preventDefault();
		apply(linked);
	}

	// The list opens under the `[[`, inside the box. Placed by script: the page's security policy
	// allows no style written into the HTML.
	let list: HTMLElement | undefined = $state();
	$effect(() => {
		if (!open || !list || !box || !typing) return;
		const at = caretAt(box, typing.start);
		const room = box.clientWidth - list.offsetWidth - 8;
		list.style.top = `${at.top + at.height + 4}px`;
		list.style.left = `${Math.max(8, Math.min(at.left - 16, room))}px`;
	});

	const segment = 'min-h-11 rounded-md px-4 text-sm font-medium transition-colors duration-150';
</script>

{#snippet tool(item: Tool, index: number)}
	<span class="group relative">
		<button
			type="button"
			aria-label={item.label}
			aria-keyshortcuts={item.key ? `${mac ? 'Meta' : 'Control'}+${item.key}` : undefined}
			tabindex={index === focused ? 0 : -1}
			class="inline-flex size-10 items-center justify-center rounded-lg text-mute transition-colors duration-150 hover:bg-soft hover:text-ink md:size-9 [&_svg]:size-5"
			onmousedown={(event) => event.preventDefault()}
			onfocus={() => (focused = index)}
			onclick={() => act(item.action)}
		>
			<Icon name={item.icon} />
		</button>
		<!-- What the button does, from a laptop up. Decoration: the button's name says it. -->
		<span
			aria-hidden="true"
			class="pointer-events-none absolute top-full left-0 z-40 mt-1 w-max translate-y-1 rounded-lg bg-ink px-3 py-2 text-xs text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 motion-reduce:transition-none max-md:hidden"
		>
			{item.label}{#if item.key}<span class="ml-2 opacity-60">{keys(item.key)}</span>{/if}
		</span>
	</span>
{/snippet}

<div class="space-y-3">
	{#if mounted && !single}
		<div class="flex lg:hidden">
			<div
				class="inline-flex rounded-lg bg-soft p-0.5 ring-1 ring-line"
				role="group"
				aria-label="View"
			>
				<button
					type="button"
					aria-pressed={tab === 'write'}
					class="{segment} {tab === 'write' ? 'bg-paper text-ink ring-1 ring-line' : 'text-mute'}"
					onclick={() => (tab = 'write')}
				>
					Write
				</button>
				<button
					type="button"
					aria-pressed={tab === 'preview'}
					class="{segment} {tab === 'preview' ? 'bg-paper text-ink ring-1 ring-line' : 'text-mute'}"
					onclick={() => (tab = 'preview')}
				>
					Preview
				</button>
			</div>
		</div>
	{/if}

	<div class={single ? '' : 'lg:grid lg:grid-cols-2 lg:items-start lg:gap-4'}>
		<div
			class="rounded-xl border border-edge bg-panel transition-colors duration-150 focus-within:border-mute {showing ===
			'preview'
				? single
					? 'hidden'
					: 'max-lg:hidden'
				: ''}"
		>
			{#if mounted}
				<div
					bind:this={toolbar}
					role="toolbar"
					aria-label="Formatting"
					aria-controls={id}
					tabindex="-1"
					class="flex flex-wrap items-center gap-0.5 border-b border-line p-1.5"
					onkeydown={moveIn}
				>
					{#each TOOLS as group, g (g)}
						{#if g > 0}<span aria-hidden="true" class="mx-1 h-5 w-px bg-line"></span>{/if}
						{#each group as item (item.action)}{@render tool(item, flat.indexOf(item))}{/each}
					{/each}
				</div>
			{/if}
			<div class="relative">
				<label class="sr-only" for={id}>Markdown</label>
				<textarea
					{id}
					bind:this={box}
					name="text"
					bind:value
					spellcheck="true"
					aria-autocomplete="list"
					aria-controls={open && options.length > 0 ? listId : undefined}
					aria-activedescendant={open && options.length > 0 ? `${listId}-${picked}` : undefined}
					class="block min-h-[60vh] w-full resize-y rounded-b-xl bg-transparent p-4 font-mono text-sm leading-relaxed focus-visible:outline-none"
					{onkeydown}
					oninput={look}
					{onpaste}
					onclick={look}
					onkeyup={(event) => {
						if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) look();
					}}
					onscroll={look}
					onblur={() => (typing = null)}></textarea>
				{#if open}
					<div
						bind:this={list}
						class="absolute z-30 w-72 max-w-[calc(100%-1rem)] rounded-xl bg-panel py-1.5 shadow-pop ring-1 ring-line"
					>
						{#if options.length > 0}
							<ul id={listId} role="listbox" aria-label="Documents to link to">
								{#each options as option, i (option.id)}
									<li
										id="{listId}-{i}"
										role="option"
										aria-selected={i === picked}
										class="mx-1.5 flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm [&_svg]:size-4 {i ===
										picked
											? 'bg-hi text-ink'
											: 'text-ink'}"
										onmousedown={(event) => {
											event.preventDefault();
											choose(option);
										}}
										onmousemove={() => (picked = i)}
									>
										<Icon name="document" />
										<span class="truncate">{option.title}</span>
									</li>
								{/each}
							</ul>
						{:else}
							<p class="px-4 py-2 text-sm text-mute">No document you can open is called that.</p>
						{/if}
					</div>
				{/if}
				<p class="sr-only" aria-live="polite">
					{open
						? options.length > 0
							? `${options.length} ${options.length === 1 ? 'document' : 'documents'} to link to. Up and down to choose, Enter to link.`
							: 'No document you can open is called that.'
						: ''}
				</p>
			</div>
		</div>
		<section
			aria-label="Preview"
			class={single
				? `min-h-[60vh] ${showing === 'preview' ? '' : 'hidden'}`
				: `${panel} min-h-[60vh] p-5 sm:p-6 ${mounted && showing === 'preview' ? '' : 'max-lg:hidden'}`}
		>
			{#if mounted}
				<!-- How the document will look, in either look: the reader's switch, here too. -->
				<div class="-mt-2 mb-2 flex justify-end"><LookSwitch inForm /></div>
			{/if}
			{#if value.trim() === ''}
				<p class="text-sm text-mute">Nothing to preview yet.</p>
			{:else}
				<MarkdownBody {html} />
			{/if}
		</section>
	</div>
</div>
