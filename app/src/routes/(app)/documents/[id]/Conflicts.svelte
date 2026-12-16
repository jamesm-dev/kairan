<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { ClashShown } from '#lib/server/rounds/conflicts.ts';
	import type { DocumentPending } from '#lib/server/rounds/pending.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Diff from '#lib/ui/Diff.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import { problemBox, savedBox, softSm, solidSm } from '#lib/ui/styles.ts';
	import Combine from './Combine.svelte';
	import { actionOn, oneAtATime, type FormAnswer } from './forms.svelte.ts';

	/**
	 * Where waiting changes say different things about one step (ADR-0020): every version, old against new,
	 * with who wants it and why. Their authors answer here: they keep theirs, accept another, or write one
	 * that combines them; the team owner can settle it. Everyone else only reads.
	 */
	let { pending, pad }: { pending: DocumentPending; pad: string } = $props();

	const form = $derived(page.form as FormAnswer);
	const gone = $derived(
		form?.where?.startsWith('clash:') === true &&
			!pending.clashes.some((c) => form.where === `clash:${c.id}`)
	);
	const to = $derived((name: string) => actionOn(page.url, name));
	const forms = oneAtATime();

	const names = new Intl.ListFormat('en', { type: 'conjunction' });
	/** "You and Member 3": the reader first, everyone once. */
	const people = (clash: ClashShown) => {
		const others = new Set(clash.versions.filter((v) => !v.you).map((v) => v.who));
		return names.format([...(clash.yours ? ['You'] : []), ...others]);
	};
	const both = (clash: ClashShown) => (clash.versions.length + clash.more > 2 ? 'All' : 'Both');
	const none = (clash: ClashShown) => (clash.versions.length + clash.more > 2 ? 'None' : 'Neither');
	const readAll = (change: string) =>
		resolve('/(app)/documents/[id]/activity/[change]', { id: page.params.id ?? '', change });
</script>

{#snippet note(where: string)}
	{#if form?.where === where}
		{#if form.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form.saved}
			<p role="status" class={savedBox}>{gone ? 'Settled.' : 'Saved.'}</p>
		{/if}
	{/if}
{/snippet}

{#snippet about(clash: ClashShown)}
	<input type="hidden" name="clash" value={clash.id} />
	<input type="hidden" name="seen" value={clash.seen} />
{/snippet}

{#if gone && form?.where}
	<div class="{pad} pb-5">{@render note(form.where)}</div>
{/if}

{#if pending.clashes.length === 0}
	<p class="{pad} text-sm leading-relaxed text-mute">No clashes.</p>
{:else}
	<ul role="list" aria-label="Clashes" class="space-y-9 {pad}">
		{#each pending.clashes as clash (clash.id)}
			{@const owner = pending.manages}
			<li class="space-y-5">
				<div class="space-y-1">
					<p class="text-sm leading-snug break-words">
						<span class="font-medium">{people(clash)}</span> want different things for the same step
					</p>
					<p class="text-sm leading-relaxed text-mute">
						{#if clash.stuck}
							{both(clash)} keep their own, so
							{owner ? 'it is up to you' : 'the team owner settles it'}.
						{:else if clash.held}
							Their time to answer is up, but {none(clash).toLowerCase()} counts until this is settled.
						{:else}
							{none(clash)} counts until this is settled.
						{/if}
					</p>
				</div>

				<ul role="list" aria-label="Versions" class="space-y-5">
					{#each clash.versions as version (version.change)}
						<li class="space-y-2.5">
							<div class="flex items-start gap-3">
								<Avatar name={version.who} size="sm" />
								<div class="min-w-0 flex-1">
									<p class="text-sm leading-snug break-words">
										<span class="font-medium">{version.you ? 'You' : version.who}</span>
										{version.you ? 'want' : 'wants'} it
										{version.removes ? 'taken out' : 'to say'}
									</p>
									<p class="mt-0.5 text-xs text-mute">
										<Moment at={version.at} />
										{#if version.kept}
											· {version.you ? 'you keep yours' : 'keeps this version'}
										{:else if !version.you}
											· has not answered yet
										{/if}
									</p>
								</div>
							</div>
							<Diff lines={version.lines} />
							{#if version.partial}
								<p class="text-xs text-mute">
									Only the start of it is shown.
									<a class="underline underline-offset-4" href={readAll(version.change)}>
										Read all of it
									</a>
								</p>
							{/if}
							<p class="text-sm leading-relaxed break-words text-mute">{version.reason}</p>
							{#if owner || (clash.yours && !version.you)}
								<form method="POST" action={to('take')} use:enhance={forms.submit}>
									{@render about(clash)}
									<input type="hidden" name="take" value={version.change} />
									<button type="submit" disabled={forms.busy} class={softSm}>
										{owner ? 'Use this version' : 'Accept this version'}
									</button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
				{#if clash.more > 0}
					<p class="text-xs text-mute">
						and {clash.more} more {clash.more === 1 ? 'version' : 'versions'}
					</p>
				{/if}

				{#if clash.yours && (pending.writes || !owner)}
					<div class="flex flex-wrap items-start gap-2">
						{#if !owner && !clash.yours.kept}
							<form method="POST" action={to('keep')} use:enhance={forms.submit}>
								{@render about(clash)}
								<button type="submit" disabled={forms.busy} class={solidSm}>Keep mine</button>
							</form>
						{/if}
						{#if pending.writes}
							<!-- New versions fold the box away again, with the new words in it. -->
							{#key clash.seen}
								<Combine
									id={clash.id}
									action={to('combine')}
									submit={forms.submit}
									busy={forms.busy}
									words={clash.yours.words}
									refused={form?.where === `clash:${clash.id}` && form.problem
										? form.words
										: undefined}
								>
									{@render about(clash)}
									<input type="hidden" name="change" value={clash.yours.change} />
								</Combine>
							{/key}
						{/if}
					</div>
				{/if}
				{@render note(`clash:${clash.id}`)}
			</li>
		{/each}
	</ul>
	{#if pending.clashCount > pending.clashes.length}
		<p class="{pad} pt-5 text-sm text-mute">
			and {pending.clashCount - pending.clashes.length} more, shown as these are settled
		</p>
	{/if}
{/if}
