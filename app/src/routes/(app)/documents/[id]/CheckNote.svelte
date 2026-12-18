<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import type { ChangeChecked, FindingLabel } from '#lib/server/findings/shown.ts';
	import { badge, chip } from '#lib/ui/styles.ts';
	import Offer from './Offer.svelte';

	/**
	 * Where a waiting change stands with the clash checker (ADR-0008, ADR-0031): in words, which checker
	 * looked, what it called each step and the exact words it quoted, and, for the change's author, wording
	 * it suggests. What the checker wrote, and what people wrote, is only ever shown as plain text.
	 */
	let {
		check,
		action,
		submit,
		busy
	}: {
		check: ChangeChecked | undefined;
		action: (name: string) => string;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	const LABELS: Record<FindingLabel, string> = {
		contradiction: 'Contradiction',
		wording: 'Wording',
		addition: 'Addition'
	};
	const stepsWithNotes = $derived(
		(check?.steps ?? []).filter((s) => s.findings.length > 0 || s.clashes.length > 0 || s.wording)
	);
</script>

{#if check}
	<div class="space-y-2.5" data-check={check.submissionId}>
		<p class="flex flex-wrap items-center gap-2 text-xs text-mute">
			<span>{check.status}{check.checkerName ? ` · ${check.checkerName}` : ''}</span>
			{#if check.practice}<span class={badge}>practice</span>{/if}
		</p>
		{#if stepsWithNotes.length > 0}
			<ul role="list" aria-label="What the checker found" class="space-y-3">
				{#each stepsWithNotes as step (step.sectionId)}
					<li class="space-y-2">
						{#each step.findings as found, i (i)}
							<p class="flex flex-wrap items-center gap-2 text-sm">
								<span class={chip}>{LABELS[found.label]}</span>
								{#if found.practice}<span class={badge}>practice</span>{/if}
							</p>
						{/each}
						{#each step.clashes as clash (clash.id)}
							<div class="space-y-1.5 text-sm leading-relaxed">
								<p class="text-xs font-medium text-mute">Quoted from this step</p>
								<blockquote class="border-l-2 border-line pl-3 break-words">
									{clash.words}
								</blockquote>
								<p class="text-xs font-medium text-mute">and from the other</p>
								<blockquote class="border-l-2 border-line pl-3 break-words">
									{clash.otherWords}
								</blockquote>
								<p class="text-xs text-mute">
									{check.checkerName ?? 'The checker'}: {clash.why}
								</p>
							</div>
						{/each}
						{#if step.wording}
							<Offer
								id={step.wording.id}
								words={step.wording.text}
								practice={step.wording.practice}
								heading="The checker suggests this wording"
								{action}
								{submit}
								{busy}
							/>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
