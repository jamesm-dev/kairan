<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { needsYou, noticeTitle } from '#lib/notices.ts';
	import type { KindSetting } from '#lib/server/notices/settings.ts';
	import { problemBox, savedBox, solid } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { PageProps } from './$types';

	/**
	 * How each kind of notice reaches you (TSK-2A0386, TSK-FAADCB): straight away or in one daily summary, and
	 * an email when nobody has seen it. A choice that cannot change is shown switched off, with the reason.
	 * One plain form: it works without script.
	 */
	let { data, form }: PageProps = $props();

	const save = oneAtATime();
	const saved = $derived(form?.saved === true);
	const problem = $derived(form?.problem);

	const WHAT: Record<KindSetting['kind'], string> = {
		needs_answer: 'A change is waiting for your answer.',
		owner_decision: 'A change to a document you own is waiting for your sign-off.',
		clash_with_yours: 'Another change touches the same steps as yours.',
		objected_to_yours: 'Someone objected to a change you sent in.',
		returned_to_you: 'A change of yours was sent back to you.',
		fresh_check:
			'A section of a document has not been looked at for a while and you are asked to check it.',
		overridden: 'An objection to a change was overridden.',
		owner_edit: 'The team owner edited a document directly.',
		official: 'A change was agreed to, so the document changed.',
		draft_overtaken: 'A change touches steps your own draft also changes.',
		submitted: 'Someone sent in a change.',
		answered: 'Someone answered on a change.',
		clash: 'A clash over a step was looked at or settled.',
		document: 'A document was renamed, shared, archived or brought back.',
		update: 'Anything else that happened.'
	};

	const choice = 'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1 text-sm';
	const box = 'size-5 flex-none accent-current';
</script>

<svelte:head>
	<title>Notices · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-12">
	<div>
		<p class="text-sm">
			<a class="underline underline-offset-2" href={resolve('/(app)/account')}>Your account</a>
		</p>
		<h1 class="mt-2 text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Notices</h1>
		<p class="mt-3 text-mute">
			Kairan tells you when something happens in your documents. Choose, for each kind, whether it
			comes straight away or waits for one daily summary. A notice that needs you can also be
			emailed when nobody has seen it for a while.
		</p>
	</div>

	<div class="space-y-3">
		{#if saved}
			<p role="status" class={savedBox}>Your choices are saved.</p>
		{/if}
		{#if problem}
			<p role="alert" class={problemBox}>{problem}</p>
		{/if}

		<form method="POST" use:enhance={save.submit} class="space-y-3">
			<ul role="list" class="space-y-3">
				{#each data.settings as s (s.kind)}
					<li class="rounded-2xl bg-soft px-4 py-3 sm:px-5">
						<fieldset class="min-w-0" aria-describedby="what-{s.kind}">
							<legend class="font-sans text-sm font-semibold">{noticeTitle(s.kind)}</legend>
							<p id="what-{s.kind}" class="text-sm leading-relaxed text-mute">{WHAT[s.kind]}</p>
							<div class="mt-1 flex flex-wrap gap-x-6">
								<label class={choice}>
									<input
										type="radio"
										class={box}
										name="when:{s.kind}"
										value="live"
										checked={!s.daily}
										disabled={s.dailyLocked !== null}
										aria-describedby={s.dailyLocked ? `daily-lock-${s.kind}` : undefined}
									/>
									Straight away
								</label>
								<label class={choice}>
									<input
										type="radio"
										class={box}
										name="when:{s.kind}"
										value="daily"
										checked={s.daily}
										disabled={s.dailyLocked !== null}
										aria-describedby={s.dailyLocked ? `daily-lock-${s.kind}` : undefined}
									/>
									In the daily summary
								</label>
							</div>
							{#if s.dailyLocked}
								<p id="daily-lock-{s.kind}" class="text-sm">{s.dailyLocked}</p>
							{/if}
							{#if needsYou(s.kind)}
								<input type="hidden" name="shown:{s.kind}" value="1" />
								<label class={choice}>
									<input
										type="checkbox"
										class={box}
										name="email:{s.kind}"
										checked={s.email}
										disabled={s.emailLocked !== null}
										aria-describedby={s.emailLocked ? `email-lock-${s.kind}` : undefined}
									/>
									Email me if nobody has seen it
								</label>
								{#if s.emailLocked}
									<p id="email-lock-{s.kind}" class="text-sm">{s.emailLocked}</p>
								{/if}
							{/if}
						</fieldset>
					</li>
				{/each}
			</ul>
			<button class={solid} type="submit" disabled={save.pending}>Save my choices</button>
		</form>
	</div>
</div>
