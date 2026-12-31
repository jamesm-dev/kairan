<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { answerWithinWords, ANSWER_WITHIN, ROUND_EVERY, roundEveryWords } from '#lib/rounds.ts';
	import type {
		DocumentPending,
		OverridableChange,
		PendingChange
	} from '#lib/server/rounds/pending.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import FormSheet from '#lib/ui/FormSheet.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import SoftSelect from '#lib/ui/SoftSelect.svelte';
	import { label, problemBox, savedBox, softInput, softSm, solidSm } from '#lib/ui/styles.ts';
	import Answers from './Answers.svelte';
	import type { FormAnswer } from './forms.svelte.ts';
	import Steps from './Steps.svelte';

	/**
	 * What only the document's owner and those who may override see, loaded only when the document has
	 * something for them (parts.ts). With `change`: the owner's yes or no to a change that waits for them.
	 * Without: the changes the reader may make official over the objections. Each form works without script,
	 * and a refusal comes back beside the change it was about with what was typed.
	 */
	let {
		pending,
		pad,
		change,
		rounds = false,
		whole = false,
		action,
		submit,
		busy
	}: {
		pending: DocumentPending;
		pad: string;
		change?: PendingChange;
		/** The team owner's settings for how often changes go out and how long people have to answer. */
		rounds?: boolean;
		/** The page of one change: it is shown whole there, so deciding on it is allowed. */
		whole?: boolean;
		action: (name: string) => string;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	const form = $derived(page.form as FormAnswer);
	/** What was typed for a change whose form was refused, else nothing. */
	const typed = (id: string, which: string[]) =>
		form?.where === `change:${id}` && form.problem && form.which && which.includes(form.which)
			? (form.reason ?? '')
			: '';
	/** Cut short in the list: nobody decides on what they were not shown, they read it all first (as for answers). */
	const cut = (c: { more: number; steps: { partial?: boolean }[] }) =>
		!whole && (c.more > 0 || c.steps.some((s) => s.partial));
	const allOf = (id: string) =>
		resolve('/(app)/documents/[id]/activity/[change]', { id: page.params.id ?? '', change: id });
	const refusal = (id: string) =>
		form?.where === `change:${id}` && form.problem ? form.problem : undefined;

	const ROUNDS_SHEET = 'rounds-sheet';
	const roundsAnswer = $derived(form?.where === 'rounds' ? form : null);
</script>

{#if change && cut(change)}
	<p class="text-sm leading-relaxed">
		This change is too long to show in full here.
		<a class="underline underline-offset-4" href={allOf(change.id)}>Read it and decide</a>
	</p>
{:else if change}
	<!-- The owner's answer: yes may say why, no must. -->
	<form
		method="POST"
		action={action('ownerApprove')}
		use:enhance={submit}
		class="space-y-3 rounded-lg bg-soft px-3.5 py-3"
		aria-label="Your decision"
	>
		<p class="text-sm leading-relaxed">
			{change.ownerWait?.standingIn
				? 'You decide this in the owner’s place.'
				: 'It becomes official when you say yes.'}
		</p>
		{#if change.answers.length > 0}<Answers answers={change.answers} settled />{/if}
		<input type="hidden" name="change" value={change.id} />
		<input type="hidden" name="revision" value={change.revision} />
		<div>
			<label class={label} for="decide-{change.id}">
				Why (needed to turn it down; everyone who reads this document sees it)
			</label>
			<textarea
				id="decide-{change.id}"
				name="reason"
				rows="2"
				maxlength="500"
				class="{softInput} py-2.5"
				value={typed(change.id, ['ownerApprove', 'ownerReject'])}></textarea>
		</div>
		<div class="flex flex-wrap gap-2">
			<button type="submit" disabled={busy} class={solidSm}>Approve</button>
			<button type="submit" formaction={action('ownerReject')} disabled={busy} class={softSm}>
				Reject
			</button>
		</div>
	</form>
{:else if rounds}
	<div class="{pad} space-y-3 pt-5">
		<p class="text-sm leading-relaxed text-mute">
			Here {roundEveryWords(pending.gate.everyHours)}, with {answerWithinWords(
				pending.gate.answerHours
			)} to answer.
			<button
				type="button"
				popovertarget={ROUNDS_SHEET}
				aria-label="Change how changes go out"
				class="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4 sm:min-h-0"
			>
				Change
			</button>
		</p>
		{#if roundsAnswer?.saved}
			<p role="status" class={savedBox}>Saved.</p>
		{/if}
	</div>
	<FormSheet
		id={ROUNDS_SHEET}
		title="How changes go out"
		line="For this document only."
		action={action('rounds')}
		enhance={submit}
		pending={busy}
		button="Save"
		problem={roundsAnswer?.problem}
		reopen={!!roundsAnswer?.problem}
	>
		<div>
			<label class={label} for="rounds-every">Changes go out</label>
			<SoftSelect id="rounds-every" name="every" small class="w-full">
				{#each ROUND_EVERY as choice (choice.hours)}
					<option value={choice.hours} selected={choice.hours === pending.gate.everyHours}>
						{choice.label}
					</option>
				{/each}
			</SoftSelect>
		</div>
		<div>
			<label class={label} for="rounds-within">People have this long to answer</label>
			<SoftSelect id="rounds-within" name="within" small class="w-full">
				{#each ANSWER_WITHIN as choice (choice.hours)}
					<option value={choice.hours} selected={choice.hours === pending.gate.answerHours}>
						{choice.label}
					</option>
				{/each}
			</SoftSelect>
		</div>
	</FormSheet>
{:else}
	<ul role="list" aria-label="Changes you can override" class="space-y-7 {pad} pb-7">
		{#each pending.overridable as o (o.id)}
			{@render overridable(o)}
		{/each}
	</ul>
{/if}

{#snippet overridable(o: OverridableChange)}
	{@const problem = refusal(o.id)}
	<li class="space-y-3">
		<div class="flex items-start gap-3">
			<Avatar name={o.who} size="sm" />
			<div class="min-w-0 flex-1">
				<p class="text-sm leading-snug break-words">
					<span class="font-medium">{o.you ? 'Your' : `${o.who}’s`}</span> change to {o.wants} went back
					after objections
				</p>
				<p class="mt-0.5 text-xs text-mute"><Moment at={o.at} /></p>
			</div>
		</div>
		<p class="rounded-lg bg-soft px-3.5 py-2.5 text-sm leading-relaxed break-words">{o.reason}</p>
		<Steps steps={o.steps} more={o.more} renumbered={o.renumbered} />
		{#if o.answers.length > 0}<Answers answers={o.answers} settled />{/if}
		{#if cut(o)}
			<p class="text-sm leading-relaxed">
				This change is too long to show in full here.
				<a class="underline underline-offset-4" href={allOf(o.id)}>Read it and override</a>
			</p>
		{:else}
			<form
				method="POST"
				action={action('override')}
				use:enhance={submit}
				class="space-y-3"
				aria-label="Override"
			>
				<p class="text-sm leading-relaxed text-mute">
					You can make this change official anyway. It goes through over the objections, and
					everyone involved sees your reason.
					{#if o.waitsFor}
						This document needs its owner’s yes, so it then waits for
						{o.waitsFor.you ? 'you' : o.waitsFor.who}{o.waitsFor.standingIn
							? ', standing in for the owner'
							: ''}.
					{/if}
				</p>
				<input type="hidden" name="change" value={o.id} />
				<div>
					<label class={label} for="override-{o.id}">Why do you override the objections?</label>
					<textarea
						id="override-{o.id}"
						name="reason"
						rows="3"
						maxlength="500"
						required
						class="{softInput} py-2.5"
						value={typed(o.id, ['override'])}></textarea>
				</div>
				<button type="submit" disabled={busy} class={softSm}>Override the objections</button>
			</form>
		{/if}
		{#if problem}<p role="alert" class={problemBox}>{problem}</p>{/if}
	</li>
{/snippet}
