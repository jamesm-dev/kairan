<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import {
		buttonSm,
		dangerSm,
		panel,
		panelInput,
		problemBox,
		solid,
		button
	} from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const answered = $derived(form as { where?: string; problem?: string; link?: string } | null);
	const zone = $derived(zoneOf(page.data.timeZone));

	// Copy needs script: the button appears only once there is some. Set after mount, never during the server render.
	// eslint-disable-next-line svelte/prefer-writable-derived
	let canCopy = $state(false);
	$effect(() => {
		canCopy = typeof navigator !== 'undefined' && !!navigator.clipboard;
	});
	let copiedLink = $state('');
	async function copy(link: string) {
		await navigator.clipboard.writeText(link);
		copiedLink = link;
	}
</script>

<svelte:head>
	<title>Share {data.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<EditorBar id={data.id} title={data.title} current="Share">
	{#snippet actions()}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]', { id: data.id })}>Open document</a>
	{/snippet}
</EditorBar>

<div class="space-y-8">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Share with a link</h1>
		<p class="mt-3 text-mute">
			Anyone with this link can read this document, without an account. They cannot change it. If
			the link gets out, anyone it reaches can read it.
		</p>
	</div>

	{#if answered?.problem}
		<p role="alert" class={problemBox}>{answered.problem}</p>
	{/if}

	{#if answered?.link}
		<div class="space-y-2 rounded-2xl bg-hi p-5" role="status">
			<label for="new-link" class="block text-sm font-semibold">Your link</label>
			<p class="text-sm">Copy it now: it is shown only this once.</p>
			<div class="flex flex-wrap gap-2">
				<input
					class="{panelInput} flex-1 font-mono text-sm"
					id="new-link"
					value={answered.link}
					readonly
				/>
				{#if canCopy}
					<button class={solid} type="button" onclick={() => answered?.link && copy(answered.link)}>
						{copiedLink === answered.link ? 'Copied' : 'Copy'}
					</button>
				{/if}
			</div>
		</div>
	{/if}

	<section class="space-y-4 {panel} px-5 py-5 sm:px-7" aria-labelledby="state-heading">
		<h2 id="state-heading" class="font-sans text-base font-semibold">Link</h2>
		{#if data.archived}
			<p>This document is archived. Its link, if one was on, no longer shows it.</p>
		{/if}
		{#if data.on && data.since}
			<p>
				A link is on, since
				<time datetime={data.since.toISOString()}>{formatMoment(data.since, zone)}</time>. It is not
				shown again: if you have lost it, make a new one.
			</p>
		{:else}
			<p>No link is on. Nobody can open this document without signing in.</p>
		{/if}
		<div class="flex flex-wrap gap-2">
			{#if !data.on && !data.archived}
				<form method="post" action="?/on">
					<button class={solid} type="submit">Turn on the link</button>
				</form>
			{/if}
			{#if data.on}
				{#if !data.archived}
					<form method="post" action="?/again">
						<button class={button} type="submit">Make a new link</button>
					</form>
				{/if}
				<form method="post" action="?/off">
					<button class={dangerSm} type="submit">Turn off the link</button>
				</form>
			{/if}
		</div>
		{#if data.on}
			<p class="text-sm text-mute">
				A new link stops the old one at once. Turning it off stops it for good.
			</p>
		{/if}
	</section>
</div>
