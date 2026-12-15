<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import { card, ghost, input, label, panelText, problemBox, solid } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { PageProps } from './$types';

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
</script>

<svelte:head>
	<title>New document · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">New document</h1>

	{#if !canCreate}
		<div class="{card} space-y-3">
			<p>Your role cannot create documents.</p>
			<p class={panelText}>Ask the team owner for a role that can edit documents.</p>
			<a class={ghost} href={resolve('/(app)/documents')}>Back to documents</a>
		</div>
	{:else}
		<form method="POST" action="?/create" use:enhance={submit} class="space-y-5">
			<div class="grid gap-4 sm:grid-cols-2">
				<div>
					<label class={label} for="title">Title</label>
					<input
						id="title"
						name="title"
						bind:value={title}
						required
						maxlength="200"
						class={input}
					/>
				</div>
				<div>
					<label class={label} for="department">Who can see it</label>
					<select id="department" name="department" bind:value={department} class={input}>
						{#if places.team}<option value="">Whole team</option>{/if}
						{#each places.departments as d (d.id)}
							<option value={d.id}>{d.name}</option>
						{/each}
					</select>
				</div>
			</div>

			<EditorPane bind:value={text} links={data.links} />

			{#if form?.problem}
				<p role="alert" class={problemBox}>{form.problem}</p>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-2">
				<a class={ghost} href={resolve('/(app)/documents')}>Cancel</a>
				<button type="submit" disabled={busy.pending} class={solid}>Create document</button>
			</div>
		</form>
	{/if}
</div>
