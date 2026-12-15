<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Avatar from '#lib/ui/Avatar.svelte';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import {
		buttonLg,
		card,
		ghost,
		ghostLg,
		panelText,
		problemBox,
		solid,
		solidLg
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { PageProps } from './$types';

	/**
	 * A new document, laid out like a document: the same bar on top with who will see it, the title as
	 * its heading (typed in place), then the Markdown. A footer that stays in view holds Preview, Cancel
	 * and Create. Who will see it is chosen in a drawer, opened by the dashed "+".
	 */
	let { data, form }: PageProps = $props();
	const places = $derived(data.places);
	const canCreate = $derived(places.team || places.departments.length > 0);
	const { submit, ...busy } = oneAtATime();

	// Writable $deriveds, so typed text survives the page's script loading and a refusal.
	let title = $derived(form?.title ?? '');
	let text = $derived(form?.text ?? '');
	let department = $derived(
		form?.department ?? (places.team ? '' : (places.departments[0]?.id ?? ''))
	);
	let preview = $state(false);
	let mounted = $state(false);
	onMount(() => (mounted = true));

	const chosen = $derived.by(() => {
		const d = places.departments.find((p) => p.id === department);
		return d
			? { name: d.name, kind: 'department' as const, line: 'Its members, by the department’s role' }
			: { name: 'Whole team', kind: 'team' as const, line: 'Everyone, each by their team role' };
	});

	const DRAWER = 'place-drawer';
	const close =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
</script>

<svelte:head>
	<title>New document · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#if !canCreate}
	<DocumentBar current="New document" />
	<div class="{card} space-y-3">
		<p>Your role cannot create documents.</p>
		<p class={panelText}>Ask the team owner for a role that can edit documents.</p>
		<a class={ghost} href={resolve('/(app)/documents')}>Back to documents</a>
	</div>
{:else}
	<form method="POST" action="?/create" use:enhance={submit}>
		<DocumentBar current="New document">
			<span class="group relative">
				<Avatar name={chosen.name} kind={chosen.kind} stacked />
				<!-- A card on hover. Decoration: the drawer says the same in words. -->
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-full right-0 z-40 mt-2 w-max max-w-64 translate-y-1 rounded-lg bg-ink px-3.5 py-2.5 text-left text-xs leading-relaxed text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100"
				>
					<span class="block font-semibold">{chosen.name}</span>
					<span class="block opacity-75">{chosen.line}</span>
				</span>
			</span>
			<button
				type="button"
				popovertarget={DRAWER}
				aria-label="Who can see this: {chosen.name}"
				class="relative inline-flex size-8 flex-none items-center justify-center rounded-full border-[1.5px] border-dashed border-mute text-mute transition-colors duration-150 before:absolute before:-inset-1.5 before:content-[''] hover:border-ink hover:text-ink [&_svg]:size-4"
			>
				<Icon name="plus" />
			</button>
		</DocumentBar>

		<label class="sr-only" for="title">Title</label>
		<input
			id="title"
			name="title"
			bind:value={title}
			required
			maxlength="200"
			autocomplete="off"
			placeholder="Untitled"
			class="-mx-2 block w-[calc(100%+1rem)] rounded-lg bg-transparent px-2 font-display text-[clamp(2rem,7vw,3rem)] leading-[1.15] font-bold tracking-[-0.02em] placeholder:text-mute/50 focus-visible:bg-soft focus-visible:outline-none"
		/>
		<p class="mt-3 py-2 text-mute">
			Write in Markdown. Type <code class="font-mono text-sm">[[</code> to link to another document.
		</p>

		<div class="mt-6">
			<EditorPane bind:value={text} links={data.links} single bind:preview />
		</div>

		{#if form?.problem}
			<p role="alert" class="{problemBox} mt-6">{form.problem}</p>
		{/if}

		<!-- Floats above the text while it scrolls; at the end it settles under the editor. It reaches past
		     the editor by exactly its padding, so the buttons line up with the editor's edges. -->
		<div
			class="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-10 -mx-3 mt-8 flex items-center justify-between gap-3 rounded-2xl bg-panel/90 px-3 py-3 shadow-pop ring-1 ring-line backdrop-blur-md sm:-mx-5 sm:px-5 sm:py-4"
		>
			<div>
				{#if mounted}
					<button type="button" class={buttonLg} onclick={() => (preview = !preview)}>
						{preview ? 'Write' : 'Preview'}
					</button>
				{/if}
			</div>
			<div class="flex items-center gap-1.5">
				<a class={ghostLg} href={resolve('/(app)/documents')}>Cancel</a>
				<!-- On a phone it reads "Create"; the full name stays for screen readers. One span, so the
				     button's gap does not open between the words; the space stays outside the hidden word,
				     where it is not trimmed away. -->
				<button type="submit" disabled={busy.pending} class={solidLg}>
					<span>Create <span class="max-sm:sr-only">document</span></span>
				</button>
			</div>
		</div>

		<div popover id={DRAWER} class="drawer" aria-labelledby="place-heading">
			<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
				<h2 id="place-heading" class="font-sans text-base font-semibold">Who can see this</h2>
				<button
					type="button"
					popovertarget={DRAWER}
					popovertargetaction="hide"
					aria-label="Close"
					class={close}
				>
					<Icon name="close" />
				</button>
			</div>
			<div class="flex-1 overflow-y-auto px-6 pt-5 pb-8">
				<p class="text-sm leading-relaxed text-mute">
					Open it to the whole team, or keep it inside one of your departments. You can change this
					later, and share it with people one by one.
				</p>
				<fieldset class="mt-7 space-y-1.5">
					<legend class="font-sans text-sm font-semibold text-mute">Who can see it</legend>
					{#if places.team}
						<label
							class="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-soft"
						>
							<input
								type="radio"
								name="department"
								value=""
								bind:group={department}
								class="size-4 accent-current"
							/>
							<Avatar name="Whole team" kind="team" size="sm" />
							<span class="flex-1 text-sm">Whole team</span>
						</label>
					{/if}
					{#each places.departments as d (d.id)}
						<label
							class="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-soft"
						>
							<input
								type="radio"
								name="department"
								value={d.id}
								bind:group={department}
								class="size-4 accent-current"
							/>
							<Avatar name={d.name} kind="department" size="sm" />
							<span class="flex-1 text-sm">{d.name}</span>
						</label>
					{/each}
				</fieldset>
				<button
					type="button"
					popovertarget={DRAWER}
					popovertargetaction="hide"
					class="{solid} mt-7 w-full"
				>
					Done
				</button>
			</div>
		</div>
	</form>
{/if}
