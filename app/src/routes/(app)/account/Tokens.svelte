<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';
	import { danger, input, panelTitle, problemBox, savedBox, soft } from '#lib/ui/styles.ts';
	import TileRow from '#lib/ui/TileRow.svelte';
	import { oneAtATime } from '../team/submit.svelte.ts';
	import type { Answer } from './+page.server.ts';

	/**
	 * Keys for an AI assistant (ADR-0009, ADR-0033): make one, name it, switch it off. A new key is shown here
	 * once, in the answer to the form, and is not kept anywhere that can show it again. Plain forms: everything
	 * works without script.
	 */
	let {
		keys,
		answer
	}: {
		keys: { id: string; name: string; createdAt: Date; lastUsedAt: Date | null }[];
		answer: Answer | null | undefined;
	} = $props();

	const make = oneAtATime();
	const withdraw = oneAtATime();
	const zone = $derived(zoneOf(page.data.timeZone));
	const made = $derived(answer?.where === 'assistantKey' && answer.token ? answer : null);
	const makeProblem = $derived(answer?.where === 'assistantKey' ? answer.problem : undefined);
	const withdrawProblem = $derived(
		answer?.where === 'withdrawAssistantKey' ? answer.problem : undefined
	);
	const withdrawn = $derived(answer?.where === 'withdrawAssistantKey' && answer.withdrawn === true);
</script>

<section class="space-y-3" aria-labelledby="assistant-heading" id="assistants">
	<h2 id="assistant-heading" class={panelTitle}>Keys for your AI assistant</h2>
	<p class="text-sm leading-relaxed text-mute">
		A key lets an AI assistant that you use read and change documents as you, with the same rules as
		you: it can do nothing you cannot. What it does shows in the record as done by you, through the
		key’s name. Switch a key off here and it stops at once.
	</p>
	<p class="text-sm leading-relaxed">
		<a
			class="inline-flex min-h-11 items-center underline underline-offset-4"
			href={resolve('/(app)/account/claude-code')}
		>
			How to use a key with Claude Code
		</a>
	</p>

	{#if made}
		<div role="status" class="space-y-3 rounded-2xl bg-soft px-4 py-4 sm:px-5">
			<p class="font-semibold">Your new key “{made.name}”. Copy it now: it is shown only once.</p>
			<code class="block rounded-lg bg-panel px-3 py-2 font-mono text-sm break-all select-all">
				{made.token}
			</code>
			<p class="text-sm leading-relaxed">
				Send it as <code class="break-all">Authorization: Bearer …</code> to
				<code class="break-all">{page.url.origin}/mcp</code>. Keep it as private as a password.
			</p>
			<p class="text-sm leading-relaxed font-medium">
				Don’t add this as a connector for a whole Claude Team or Enterprise organization: everyone
				there would act as you.
			</p>
		</div>
	{/if}
	{#if withdrawn}
		<p role="status" class={savedBox}>The key is switched off.</p>
	{/if}
	{#if withdrawProblem}
		<p role="alert" class={problemBox}>{withdrawProblem}</p>
	{/if}

	{#if keys.length === 0}
		<TileRow icon="key" title="No keys yet">
			Make one below when you want an assistant to work with your documents.
		</TileRow>
	{/if}
	{#each keys as key (key.id)}
		<TileRow icon="key" title={key.name}>
			Made {formatMoment(key.createdAt, zone)} ·
			{#if key.lastUsedAt}
				last used {formatMoment(key.lastUsedAt, zone)}
			{:else}
				never used
			{/if}
			{#snippet action()}
				<form method="POST" action="?/withdrawAssistantKey" use:enhance={withdraw.submit}>
					<input type="hidden" name="key" value={key.id} />
					<button
						class={danger}
						type="submit"
						disabled={withdraw.pending}
						aria-label="Switch off the key {key.name}"
					>
						Switch off
					</button>
				</form>
			{/snippet}
		</TileRow>
	{/each}

	<form
		method="POST"
		action="?/assistantKey"
		use:enhance={make.submit}
		class="flex flex-wrap items-end gap-3 pt-2"
	>
		<div class="min-w-0 flex-1 basis-56">
			<label for="assistant-key-name">Name of the new key</label>
			<input
				class={input}
				id="assistant-key-name"
				name="name"
				type="text"
				maxlength="60"
				autocomplete="off"
				placeholder="For example: Claude on my laptop"
				aria-invalid={makeProblem ? 'true' : undefined}
				aria-describedby={makeProblem ? 'assistant-key-error' : undefined}
			/>
		</div>
		<button class={soft} type="submit" disabled={make.pending}>Make a key</button>
	</form>
	{#if makeProblem}
		<p id="assistant-key-error" role="alert" class="text-sm text-red">{makeProblem}</p>
	{/if}
</section>
