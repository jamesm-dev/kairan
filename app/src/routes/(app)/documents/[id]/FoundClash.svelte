<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import type { Role } from '#lib/clashes.ts';
	import type { ClashShown, FoundShown } from '#lib/server/rounds/conflicts.ts';
	import type { DocumentPending } from '#lib/server/rounds/pending.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Diff from '#lib/ui/Diff.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import {
		badge,
		ghostSm,
		label,
		problemBox,
		softInput,
		softSm,
		solidSm,
		summary
	} from '#lib/ui/styles.ts';
	import Saved from './Saved.svelte';
	import Combine from './Combine.svelte';
	import type { FormAnswer } from './forms.svelte.ts';

	/**
	 * A clash the checker found (ADR-0008, ADR-0032): the two versions with the exact words it quoted, what
	 * the other side wrote (the checker's own reading apart, marked as its own), and what each person may do:
	 * keep their own, accept the other, write another, say it is not a clash (with a reason everyone sees),
	 * ask for a combined version, or, for whoever settles ties, choose one. Everything the checker or a
	 * person wrote is shown as plain text, in a block of its own, so none of it can pass for a line of ours.
	 */
	let {
		clash,
		found,
		pending,
		action,
		submit,
		busy
	}: {
		clash: ClashShown;
		found: FoundShown;
		pending: DocumentPending;
		action: (name: string) => string;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	const form = $derived(page.form as FormAnswer);
	const mine = $derived(form?.where === `clash:${clash.id}`);
	const roles: Role[] = $derived(
		found.you === 'change' ? ['other', 'change'] : ['change', 'other']
	);
	const sideOf = (role: Role) => found.sides.find((s) => s.role === role);
	const officialSides = $derived(clash.versions.filter((v) => v.change === '').length);
	const nameOf = (role: Role) =>
		officialSides === 2
			? role === 'change'
				? 'The first line'
				: 'The second line'
			: versionOf(role)?.change === ''
				? 'The official line'
				: `${sideOf(role)?.you ? 'Your' : `${sideOf(role)?.who ?? 'Someone'}'s`} version`;
	const useWords = (role: Role) => nameOf(role).replace(/^(The|Your) /, (m) => m.toLowerCase());
	const versionOf = (role: Role) => clash.versions[roles.indexOf(role)];
	const quoteOf = (role: Role) => (role === 'change' ? found.change.quote : found.other.quote);
	/** What a side answered, in words that fit who is reading: "you keep your own words", "Ana keeps their own words". */
	const answerWords = (answer: 'kept' | 'accepted' | 'combined' | 'not_a_clash', you: boolean) =>
		({
			kept: you ? 'keep your own words' : 'keeps their own words',
			accepted: you ? 'accept the other words' : 'accepts the other words',
			combined: you ? 'wrote another version' : 'wrote another version',
			not_a_clash: you ? 'say it is not a clash' : 'says it is not a clash'
		})[answer];
	const side = $derived(found.you !== null);
	const settler = $derived(pending.tieBreaker !== null);
	const open = $derived(found.outcome === 'waiting' || found.outcome === 'stuck');
	const ownLine = $derived(clash.yours !== null && clash.yours.change === '');
	// Proposing needs the right to write; so does taking the checker's combined version.
	const writes = $derived(pending.writes && side);
	const proposeHint = $derived(
		ownLine
			? 'It opens as your own draft, to send as a change of its own. The official line stays as it is.'
			: 'It goes into your change, which everyone is asked about again, and the checker looks at it afresh.'
	);
</script>

{#snippet block(text: string)}
	<blockquote
		class="border-l-2 border-line pl-3 text-sm leading-relaxed break-words whitespace-pre-line"
	>
		{text}
	</blockquote>
{/snippet}

{#snippet about()}
	<input type="hidden" name="clash" value={clash.id} />
	<input type="hidden" name="seen" value={clash.seen} />
	{#if ownLine}<input type="hidden" name="line" value="1" />{/if}
{/snippet}

<div class="space-y-5" data-found={clash.id}>
	<div class="space-y-1">
		<p class="flex flex-wrap items-center gap-2 text-sm leading-snug">
			<span class="font-medium">
				{officialSides === 2
					? 'Two official lines may clash'
					: officialSides === 1
						? 'A change may clash with an official line'
						: 'Two changes may clash'}
			</span>
			{#if found.practice}<span class={badge}>practice</span>{/if}
		</p>
		<p class="text-sm leading-relaxed text-mute">
			Found by the {found.checker}.
			{#if officialSides === 2}
				Nothing waits on it.
			{:else if clash.held}
				Its time to answer is up, and it carries on once this is settled.
			{:else if officialSides === 1}
				The change does not count until this is settled.
			{:else}
				Neither change counts until this is settled.
			{/if}
		</p>
	</div>

	{#if found.relay}
		<div class="space-y-2.5" role="group" aria-label="What the other side wrote">
			<p class="text-sm leading-relaxed">{found.relay.intro}</p>
			{@render block(found.relay.words)}
			{#if found.relay.reason !== null}
				<p class="text-xs font-medium text-mute">Their reason</p>
				{@render block(found.relay.reason)}
			{:else if found.relay.noReason}
				<p class="text-sm text-mute">{found.relay.noReason}</p>
			{/if}
			<p class="text-xs font-medium text-mute">{found.relay.checkerName} says</p>
			{@render block(found.relay.checkerWhy)}
			<p class="text-xs leading-relaxed text-mute">{found.relay.note}</p>
		</div>
	{:else}
		<div class="space-y-2.5">
			<p class="text-xs font-medium text-mute">{found.checker} says</p>
			{@render block(found.why)}
		</div>
	{/if}

	<ul role="list" aria-label="Versions" class="space-y-5">
		{#each roles as role (role)}
			{@const version = versionOf(role)}
			<li class="space-y-2.5" data-version={role}>
				<div class="flex items-start gap-3">
					<Avatar name={version?.who ?? 'Nobody'} size="sm" />
					<div class="min-w-0 flex-1">
						<p class="text-sm leading-snug font-medium break-words">{nameOf(role)}</p>
						<p class="mt-0.5 text-xs text-mute">
							{#if version?.at}<Moment at={version.at} />{/if}
							{#if sideOf(role)?.answer}
								· {sideOf(role)?.you ? 'you' : sideOf(role)?.who}
								{answerWords(sideOf(role)!.answer!, sideOf(role)!.you)}
							{/if}
						</p>
					</div>
				</div>
				{#if version}<Diff lines={version.lines} />{/if}
				{#if version?.reason}
					<p class="text-sm leading-relaxed break-words text-mute">{version.reason}</p>
				{/if}
				<p class="text-xs font-medium text-mute">The checker quoted</p>
				{@render block(quoteOf(role))}
				{#if sideOf(role)?.reason}
					<p class="text-xs font-medium text-mute">Why it is not a clash, as they put it</p>
					{@render block(sideOf(role)!.reason!)}
				{/if}
			</li>
		{/each}
	</ul>

	{#if found.outcome === 'dismissed'}
		<p class="text-sm text-mute">Someone said this is not a clash.</p>
	{:else if found.outcome === 'stuck'}
		<p class="text-sm leading-relaxed text-mute">
			{settler
				? 'It is up to you.'
				: found.settledBy === 'creator'
					? "The document's creator settles it."
					: found.settledBy === 'document'
						? "The document's owner or the team owner settles it."
						: 'The team owner settles it.'}
		</p>
	{:else if found.waitsFor.length > 0}
		<p class="text-sm leading-relaxed text-mute">Waiting for {found.waitsFor.join(' and ')}.</p>
	{/if}

	{#if clash.proposal}
		<div class="space-y-2.5">
			<p class="flex flex-wrap items-center gap-2 text-xs font-medium text-mute">
				A combined version the checker suggests
				{#if clash.proposal.practice}<span class={badge}>practice</span>{/if}
			</p>
			{@render block(clash.proposal.text)}
			{#if writes && open}
				<form method="POST" action={action('proposeFound')} use:enhance={submit}>
					{@render about()}
					<input type="hidden" name="words" value={clash.proposal.text} />
					<button type="submit" disabled={busy} class={solidSm}>Use this combined version</button>
				</form>
			{/if}
		</div>
	{/if}

	{#if open && (side || settler || found.mayDismiss)}
		<div class="flex flex-wrap items-start gap-2">
			{#if side}
				{#if !clash.yours?.kept}
					<form method="POST" action={action('keepFound')} use:enhance={submit}>
						{@render about()}
						<button type="submit" disabled={busy} class={solidSm}>Keep mine</button>
					</form>
				{/if}
				<form method="POST" action={action('acceptFound')} use:enhance={submit}>
					{@render about()}
					<button type="submit" disabled={busy} class={softSm}>Accept theirs</button>
				</form>
			{/if}
			{#if writes}
				{#key clash.seen}
					<Combine
						id={clash.id}
						action={action('proposeFound')}
						{submit}
						{busy}
						words={clash.yours?.words ?? ''}
						refused={mine && form?.problem ? form.words : undefined}
						hint={proposeHint}
					>
						{@render about()}
					</Combine>
				{/key}
			{/if}
			{#if !clash.proposal && (side || settler)}
				<form method="POST" action={action('askCombined')} use:enhance={submit}>
					<input type="hidden" name="clash" value={clash.id} />
					<input type="hidden" name="found" value="1" />
					<button type="submit" disabled={busy} class={ghostSm}>Ask for a combined version</button>
				</form>
			{/if}
		</div>

		{#if found.mayDismiss}
			<details class="open:basis-full" open={mine && !!form?.problem && form.which === 'notAClash'}>
				<summary class="{summary} {softSm}">This is not a clash</summary>
				<form
					method="POST"
					action={action('notAClash')}
					use:enhance={submit}
					class="space-y-3 pt-3"
				>
					{@render about()}
					<div>
						<label class={label} for="not-{clash.id}">Why is it not a clash?</label>
						<textarea
							id="not-{clash.id}"
							name="reason"
							required
							rows="2"
							aria-describedby="not-hint-{clash.id}"
							class="{softInput} py-2.5"
							>{mine && form?.which === 'notAClash' ? (form.reason ?? '') : ''}</textarea
						>
					</div>
					<p id="not-hint-{clash.id}" class="text-xs leading-relaxed text-mute">
						Everyone who can read the document sees your reason, with the checker's name.
					</p>
					<button type="submit" disabled={busy} class={solidSm}>It is not a clash</button>
				</form>
			</details>
		{/if}

		{#if settler}
			<details class="open:basis-full" open={mine && !!form?.problem && form.which === 'breakTie'}>
				<summary class="{summary} {softSm}">Settle it</summary>
				<form method="POST" action={action('breakTie')} use:enhance={submit} class="space-y-3 pt-3">
					{@render about()}
					<div>
						<label class={label} for="settle-{clash.id}">
							{pending.reasonRequired ? 'Why do you settle it this way?' : 'Why? (optional)'}
						</label>
						<textarea
							id="settle-{clash.id}"
							name="reason"
							required={pending.reasonRequired}
							rows="2"
							class="{softInput} py-2.5"
							>{mine && form?.which === 'breakTie' ? (form.reason ?? '') : ''}</textarea
						>
					</div>
					{#if pending.reasonRequired}
						<p class="text-xs leading-relaxed text-mute">Everyone sees why.</p>
					{/if}
					<div class="flex flex-wrap gap-2">
						{#each roles as role (role)}
							<button type="submit" name="take" value={role} disabled={busy} class={softSm}>
								Use {useWords(role)}
							</button>
						{/each}
					</div>
				</form>
			</details>
		{/if}
	{/if}

	{#if mine}
		{#if form?.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form?.saved}
			<Saved {form} />
		{/if}
	{/if}
</div>
