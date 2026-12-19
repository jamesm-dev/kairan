<script lang="ts">
	import { resolve } from '$app/paths';
	import EditorBar from '#lib/ui/EditorBar.svelte';
	import {
		button,
		buttonSm,
		input,
		label,
		panel,
		problemBox,
		savedBox,
		solid
	} from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const s = $derived(data.settings);
	// What the last form answered, shown beside the form it was for, with what was typed kept.
	const answered = $derived(
		form as {
			where?: string;
			problem?: string;
			saved?: boolean;
			reason?: string;
			owner?: string;
		} | null
	);
	const chosen = $derived(
		answered?.where === 'owner' && answered.problem && answered.owner !== undefined
			? answered.owner
			: (s.selected ?? '')
	);
</script>

<svelte:head>
	<title>Owner of {s.title} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<EditorBar id={s.id} title={s.title} current="Owner">
	{#snippet actions()}
		<a class={buttonSm} href={resolve('/(app)/documents/[id]', { id: s.id })}>Open document</a>
	{/snippet}
</EditorBar>

<div class="space-y-8">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Owner and sign-off</h1>
		<p class="mt-3 text-mute">
			{s.title}. With sign-off on, a change that people agreed to waits for the owner’s yes or no
			before it becomes official.
		</p>
	</div>

	<section class="space-y-2 {panel} px-5 py-5 sm:px-7" aria-labelledby="now-heading">
		<h2 id="now-heading" class="font-sans text-base font-semibold">Now</h2>
		<p>
			{#if s.named}
				Owner: <span class="font-medium">
					{s.named.you ? 'You' : s.named.who}
				</span>{#if !s.named.canRead}, who can no longer read it{/if}.
			{:else}
				This document has no owner.
			{/if}
			{#if s.decides?.standingIn}
				{s.decides.you ? 'You decide' : `${s.decides.who}, the team owner, decides`} in the owner’s place
				until a new owner is named.
			{/if}
		</p>
		<p>
			Owner sign-off is <span class="font-medium">{s.signOff ? 'on' : 'off'}</span>.
			{#if s.signOff}
				Changes wait for {s.decides ? (s.decides.you ? 'you' : s.decides.who) : 'the owner'}.
			{/if}
		</p>
		{#if s.archived}
			<p class="text-sm text-mute">This document is archived, so these cannot be changed.</p>
		{/if}
	</section>

	{#if s.mayChange}
		<form
			method="POST"
			action={s.find ? `?/owner&find=${encodeURIComponent(s.find)}` : '?/owner'}
			class="space-y-4"
			aria-label="Owner"
		>
			<h2 class="font-sans text-base font-semibold">Who owns it</h2>
			{#if answered?.where === 'owner' && answered.saved}
				<p class={savedBox} role="status">Saved.</p>
			{:else if answered?.where === 'owner' && answered.problem}
				<p class={problemBox} role="alert">{answered.problem}</p>
			{/if}
			<div>
				<label class={label} for="owner">Owner</label>
				<select id="owner" name="owner" class={input}>
					<option value="" selected={chosen === ''}>No owner</option>
					{#each s.choices as c (c.accountId)}
						<option value={c.accountId} selected={c.accountId === chosen}>{c.name}</option>
					{/each}
				</select>
				{#if s.more || s.find}
					<p class="mt-2 text-sm text-mute">
						{s.more ? 'Only some members are listed.' : ''} Type part of a name below to find one.
					</p>
				{/if}
			</div>
			<div>
				<label class={label} for="owner-reason">Why (optional, up to 500 characters)</label>
				<textarea
					id="owner-reason"
					name="reason"
					rows="2"
					maxlength="500"
					class={input}
					value={answered?.where === 'owner' && answered.problem ? (answered.reason ?? '') : ''}
				></textarea>
			</div>
			<button class={solid} type="submit">Save the owner</button>
		</form>

		<!-- A plain search, so it works without script: it only narrows the list above. -->
		<form method="GET" class="flex flex-wrap items-end gap-3" aria-label="Find a member">
			<div class="min-w-0 flex-1">
				<label class={label} for="find">Find a member</label>
				<input id="find" name="find" type="search" maxlength="100" class={input} value={s.find} />
			</div>
			<button class={button} type="submit">Find</button>
		</form>

		<form method="POST" action="?/signOff" class="space-y-4" aria-label="Sign-off">
			<h2 class="font-sans text-base font-semibold">Owner sign-off</h2>
			{#if answered?.where === 'signOff' && answered.saved}
				<p class={savedBox} role="status">Saved.</p>
			{:else if answered?.where === 'signOff' && answered.problem}
				<p class={problemBox} role="alert">{answered.problem}</p>
			{/if}
			<p class="text-sm text-mute">
				{s.signOff
					? 'Switching it off leaves the changes that wait for the owner waiting.'
					: 'It needs an owner named first.'}
			</p>
			<input type="hidden" name="on" value={s.signOff ? 'false' : 'true'} />
			<div>
				<label class={label} for="sign-reason">Why (optional, up to 500 characters)</label>
				<textarea
					id="sign-reason"
					name="reason"
					rows="2"
					maxlength="500"
					class={input}
					value={answered?.where === 'signOff' && answered.problem ? (answered.reason ?? '') : ''}
				></textarea>
			</div>
			<button class={solid} type="submit">
				{s.signOff ? 'Switch sign-off off' : 'Switch sign-off on'}
			</button>
		</form>
	{:else}
		<p class="text-sm text-mute">
			Only the person who made the document and the team owner change these.
		</p>
	{/if}
</div>
