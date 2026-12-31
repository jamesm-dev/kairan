<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import type { LineOffer, PassOffer } from '#lib/server/findings/shown.ts';
	import Moment from '#lib/ui/Moment.svelte';
	import { badge, ghostSm, problemBox, solidSm } from '#lib/ui/styles.ts';
	import type { FormAnswer } from './forms.svelte.ts';
	import Offer from './Offer.svelte';

	/**
	 * What the checker offers people who can edit (TSK-E37F0A): better wording for an official line they
	 * last wrote, and a wording pass over the document once a round has finished. Taking either opens their
	 * own private draft, never the official text.
	 */
	let {
		lines,
		pass,
		action,
		submit,
		busy
	}: {
		lines: LineOffer[];
		pass: PassOffer | null;
		action: (name: string) => string;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	const form = $derived(page.form as FormAnswer);
	const mine = $derived(pass !== null && form?.where === `suggestion:${pass.id}`);
</script>

{#if lines.length > 0}
	<ul role="list" aria-label="Wording for lines you wrote" class="space-y-3">
		{#each lines as line (line.id)}
			<li class="space-y-1.5">
				<p class="text-xs text-mute">Your line now says</p>
				<p class="text-sm leading-relaxed break-words whitespace-pre-line">{line.seen}</p>
				<Offer
					id={line.id}
					words={line.text}
					practice={line.practice}
					heading="The checker suggests this wording for it"
					draft
					{action}
					{submit}
					{busy}
				/>
			</li>
		{/each}
	</ul>
{/if}

{#if pass}
	<div class="space-y-2.5 rounded-lg border border-line px-3.5 py-3" data-pass={pass.id}>
		<p class="flex flex-wrap items-center gap-2 text-sm font-medium">
			A wording pass is ready
			{#if pass.practice}<span class={badge}>practice</span>{/if}
		</p>
		<p class="text-sm leading-relaxed text-mute">
			The checker tidied the wording of {pass.steps === 1 ? '1 step' : `${pass.steps} steps`}, <Moment
				at={pass.at}
			/>. Taking it opens your own private draft. Nothing official changes until you send it.
		</p>
		<div class="flex flex-wrap gap-2">
			<form method="POST" action={action('takeSuggestion')} use:enhance={submit}>
				<input type="hidden" name="suggestion" value={pass.id} />
				<input type="hidden" name="draft" value="1" />
				<button type="submit" disabled={busy} class={solidSm}>Take it as my draft</button>
			</form>
			<form method="POST" action={action('ignoreSuggestion')} use:enhance={submit}>
				<input type="hidden" name="suggestion" value={pass.id} />
				<button type="submit" disabled={busy} class={ghostSm}>Ignore it</button>
			</form>
		</div>
		{#if mine && form?.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{/if}
	</div>
{/if}
