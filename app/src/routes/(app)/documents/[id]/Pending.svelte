<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { answerWithinWords } from '#lib/rounds.ts';
	import type { ChecksShown } from '#lib/server/findings/shown.ts';
	import type { BackChange, DocumentPending, PendingChange } from '#lib/server/rounds/pending.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import { ghostSm, problemBox, savedBox, softSm, solidSm } from '#lib/ui/styles.ts';
	import Answers from './Answers.svelte';
	import { actionOn, oneAtATime, type FormAnswer } from './forms.svelte.ts';
	import type { Parts } from './parts.ts';
	import PendingAnswer from './PendingAnswer.svelte';
	import Steps from './Steps.svelte';

	/**
	 * The changes that wait for agreement (ADR-0018): each with who wants it and why, old against new,
	 * until when people answer, and what they said so far. Someone who was asked answers here; the author
	 * revises it or takes it back. Above them, the reader's own changes that went back to them.
	 *
	 * Every form works without script, and answers on the page it is on. A change too long for the list is
	 * answered on a page of its own, where it is shown `whole`: nobody agrees to what they were not shown.
	 */
	let {
		pending,
		pad,
		checks,
		parts,
		whole = false
	}: {
		pending: DocumentPending;
		pad: string;
		checks: ChecksShown;
		parts: Parts;
		whole?: boolean;
	} = $props();

	// The answer of the page's last form. It is shown by the change it was about.
	const form = $derived(page.form as FormAnswer);
	// It was about a change that does not show any more: settled, taken back or let go meanwhile.
	const gone = $derived(
		form?.where?.startsWith('change:') === true &&
			![...pending.waiting, ...pending.back, ...pending.overridable].some(
				(c) => form.where === `change:${c.id}`
			)
	);
	const to = $derived((name: string) => actionOn(page.url, name));
	const forms = oneAtATime();
	const submit = forms.submit;
	const busy = $derived(forms.busy);

	const WHY_BACK: Record<BackChange['why'], string> = {
		objected: 'More than half of the people asked objected.',
		changed:
			'A step it changes was changed by someone else before it was agreed to, so it was not used.',
		taken: 'You took it back.',
		long: 'With the other changes, it would have made the document too long.',
		settled: 'The team owner settled a clash with another version of the step it changes.',
		left: 'You left the team while it waited, so it was not used.',
		rejected: 'The document’s owner turned it down.'
	};
	/** How many objections there are, and how many it takes. */
	function tally({ standing, answers }: PendingChange): string {
		const asked = answers.filter((a) => a.answer !== 'left').length;
		const author = standing.total > asked;
		const people = `${standing.total} ${standing.total === 1 ? 'person' : 'people'}`;
		const now =
			standing.object === 0
				? 'Nobody objects so far.'
				: `${standing.object} of ${people} ${standing.object === 1 ? 'objects' : 'object'} so far.`;
		const counted = author ? ', counting its author as agreeing' : '';
		return standing.toSendBack > asked
			? `${now} Objections show beside the change but cannot send it back here${counted}.`
			: `${now} It takes ${standing.toSendBack} of ${people} to send it back${counted}.`;
	}
	const cut = (change: PendingChange | BackChange) =>
		!whole && (change.more > 0 || change.steps.some((s) => s.partial));
	const allOf = (change: PendingChange | BackChange) =>
		resolve('/(app)/documents/[id]/activity/[change]', {
			id: page.params.id ?? '',
			change: change.id
		});
	const within = $derived(answerWithinWords(pending.gate.answerHours));
</script>

{#snippet note(where: string)}
	{#if form?.where === where}
		{#if form.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form.saved}
			<p role="status" class={savedBox}>Saved.</p>
		{/if}
	{/if}
{/snippet}

{#snippet why(text: string)}
	<p class="rounded-lg bg-soft px-3.5 py-2.5 text-sm leading-relaxed break-words">{text}</p>
{/snippet}

{#snippet readAll(change: PendingChange | BackChange)}
	<p class="text-sm">
		<a class="underline underline-offset-4" href={allOf(change)}>Read all of it</a>
	</p>
{/snippet}

{#if gone && form?.where}
	<div class="{pad} pb-5">{@render note(form.where)}</div>
{/if}

{#if !whole && parts.Offers && (checks.lines.length > 0 || checks.pass)}
	<div class="{pad} space-y-3 pb-7">
		<parts.Offers lines={checks.lines} pass={checks.pass} action={to} {submit} {busy} />
	</div>
{/if}

{#if pending.back.length > 0}
	<ul role="list" aria-label="Back with you" class="space-y-7 {pad} pb-7">
		{#each pending.back as change (change.id)}
			<li class="space-y-3">
				<div>
					<p class="text-sm leading-snug">
						<span class="font-medium">Back with you:</span> your change to {change.wants}
					</p>
					<p class="mt-0.5 text-xs text-mute"><Moment at={change.at} /></p>
				</div>
				<p class="text-sm leading-relaxed text-mute">{WHY_BACK[change.why]}</p>
				{@render why(change.reason)}
				<Steps steps={change.steps} more={change.more} renumbered={change.renumbered} />
				{#if cut(change)}{@render readAll(change)}{/if}
				{#if change.answers.length > 0}<Answers answers={change.answers} settled />{/if}
				<div class="flex flex-wrap gap-2">
					{#if !pending.archived}
						<form method="POST" action={to('revise')} use:enhance={submit}>
							<input type="hidden" name="change" value={change.id} />
							<button type="submit" disabled={busy} class={softSm}>Edit it again</button>
						</form>
					{/if}
					<form method="POST" action={to('letGo')} use:enhance={submit}>
						<input type="hidden" name="change" value={change.id} />
						<button type="submit" disabled={busy} class={ghostSm}>Let it go</button>
					</form>
				</div>
				{@render note(`change:${change.id}`)}
			</li>
		{/each}
	</ul>
{/if}

{#if parts.OwnerPanel && pending.overridable.length > 0}
	<parts.OwnerPanel {pending} {pad} {whole} action={to} {submit} {busy} />
{/if}

{#if pending.waiting.length > 0}
	<ul role="list" aria-label="Waiting changes" class="space-y-9 {pad}">
		{#each pending.waiting as change (change.id)}
			<li class="space-y-3">
				<div class="flex items-start gap-3">
					<Avatar name={change.who} size="sm" />
					<div class="min-w-0 flex-1">
						<p class="text-sm leading-snug break-words">
							<span class="font-medium">{change.you ? 'You' : change.who}</span>
							{change.you ? 'want' : 'wants'} to {change.wants}
						</p>
						<p class="mt-0.5 text-xs text-mute"><Moment at={change.at} /></p>
					</div>
				</div>
				{@render why(change.reason)}
				{#if change.revised}
					<div class="space-y-1.5">
						<p class="text-xs font-medium text-mute">
							Revised <Moment at={change.revised.at} />, so everyone is asked again
						</p>
						{@render why(change.revised.reason)}
					</div>
				{/if}
				<Steps steps={change.steps} more={change.more} renumbered={change.renumbered} />
				{#if parts.CheckNote}
					<parts.CheckNote
						check={checks.changes.find((c) => c.submissionId === change.id)}
						action={to}
						{submit}
						{busy}
					/>
				{/if}
				{#if cut(change) && (!change.yours || change.goesOut)}{@render readAll(change)}{/if}
				{#if change.since}
					<p class="text-sm leading-relaxed text-warn">
						{change.since === 'owner' ? 'The owner' : 'Someone else'} changed a step here since. This
						change will not go over it{change.ownerWait
							? '.'
							: `: it goes back to ${change.you ? 'you' : change.who} when its time is up.`}
					</p>
				{/if}

				{#if change.clashes}
					<p class="text-sm leading-relaxed text-warn">
						Another change says something else about a step here. Neither counts until that is
						settled,
						{whole ? "under Conflicts in the document's activity" : 'under Conflicts'}.
					</p>
				{/if}

				{#if change.ownerWait}
					<p class="text-sm leading-relaxed">
						Waits for {change.ownerWait.you ? 'you' : change.ownerWait.who}{change.ownerWait
							.standingIn
							? ', standing in for the owner,'
							: ''} since <Moment at={change.ownerWait.since} />.
					</p>
					{#if parts.OwnerPanel && change.ownerWait.mayDecide}
						<parts.OwnerPanel {pending} {pad} {change} {whole} action={to} {submit} {busy} />
					{/if}
				{:else if change.goesOut}
					<p class="text-sm leading-relaxed text-mute">
						Goes out <Moment at={change.goesOut} />, with any others. People then have {within} to answer.
					</p>
				{:else if change.held === 'late'}
					<p class="text-sm leading-relaxed">
						The time to answer is up.
						<span class="text-mute">No response counted as agreeing.</span>
					</p>
					<Answers answers={change.answers} settled />
				{:else if change.deadline}
					<p class="text-sm leading-relaxed">
						Open until <span class="font-medium"><Moment at={change.deadline} /></span>.
						<span class="text-mute">No response counts as agreeing.</span>
					</p>
					<Answers answers={change.answers} />
					<p class="text-xs leading-relaxed text-mute">{tally(change)}</p>
				{/if}

				{#if change.yours && !change.goesOut && cut(change)}
					<p class="text-sm leading-relaxed text-mute">
						This change is too long to show in full here. Read all of it, then answer.
					</p>
					<a class={change.yours.answer === null ? solidSm : softSm} href={allOf(change)}>
						{change.yours.answer === null ? 'Read it and answer' : 'Read it or change your answer'}
					</a>
				{:else if change.yours && !change.goesOut}
					<!-- A new answer folds the box for a reason away again. -->
					{#key `${change.revision} ${change.yours.answer} ${change.yours.reason}`}
						<PendingAnswer
							{change}
							yours={change.yours}
							action={to('answer')}
							{submit}
							{busy}
							refused={form?.where === `change:${change.id}` && form.problem
								? form.reason
								: undefined}
						/>
					{/key}
				{/if}

				{#if change.you}
					<div class="flex flex-wrap gap-2">
						{#if !pending.archived}
							<form method="POST" action={to('revise')} use:enhance={submit}>
								<input type="hidden" name="change" value={change.id} />
								<button type="submit" disabled={busy} class={softSm}>Revise it</button>
							</form>
						{/if}
						<form method="POST" action={to('takeBack')} use:enhance={submit}>
							<input type="hidden" name="change" value={change.id} />
							<button type="submit" disabled={busy} class={ghostSm}>Take it back</button>
						</form>
					</div>
				{/if}
				{@render note(`change:${change.id}`)}
			</li>
		{/each}
	</ul>
	{#if !whole && pending.count > pending.waiting.length}
		<p class="{pad} pt-5 text-sm text-mute">
			and {pending.count - pending.waiting.length} more, shown as these are settled
		</p>
	{/if}
{:else if whole}
	{#if pending.back.length === 0 && pending.overridable.length === 0}
		<p class="{pad} text-sm leading-relaxed text-mute">
			This change is not waiting any more. What became of it is in the document's activity.
		</p>
	{/if}
{:else}
	<p class="{pad} text-sm leading-relaxed text-mute">
		Nothing is waiting.
		{#if !pending.gate.gated}
			A submitted change becomes official at once.
		{:else if pending.approvers === 0}
			Changes here should wait for agreement, but nobody can approve them, so they are official at
			once.
		{:else}
			A change here waits for people to agree to it.
		{/if}
	</p>
{/if}

{#if parts.OwnerPanel && pending.gate.gated && pending.manages && !whole}
	<parts.OwnerPanel {pending} {pad} rounds action={to} {submit} {busy} />
{/if}

{#if !whole}
	<p class="{pad} pt-5 text-sm">
		<a
			class="underline underline-offset-4"
			href={resolve('/(app)/documents/[id]/owner', { id: page.params.id ?? '' })}
		>
			Owner and sign-off
		</a>
	</p>
{/if}
