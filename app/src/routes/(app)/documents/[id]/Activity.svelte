<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		ACTIVITY_COOKIE,
		ACTIVITY_SHARE_COOKIE,
		MOST_SHARE,
		type ActivityState
	} from '#lib/activity.ts';
	import { keepPreference } from '#lib/preference.ts';
	import type { DocumentHistory } from '#lib/server/documents/history.ts';
	import type { ChecksShown } from '#lib/server/findings/shown.ts';
	import type { DocumentPending } from '#lib/server/rounds/pending.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import ActivityLists from './ActivityLists.svelte';
	import type { Parts } from './parts.ts';

	/**
	 * A document's activity, beside it (ADR-0018). From `xl` up the panel sits beside the text until
	 * folded away, and its left edge is dragged to widen it; from md to xl it is a drawer over the page, and
	 * on a phone a sheet from the bottom. While it is away, a round button at the bottom right brings it. The same lists have a page of
	 * their own, one link away.
	 */
	let {
		history,
		pending,
		checks,
		parts,
		saved,
		documentId,
		editing = false
	}: {
		history: DocumentHistory;
		pending: DocumentPending;
		checks: ChecksShown;
		parts: Parts;
		/** Whether it sits beside the text, as last left in this browser. */
		saved: ActivityState;
		documentId: string;
		/** The text is being edited: the round button keeps clear of the bar at the bottom. */
		editing?: boolean;
	} = $props();

	const PANEL = 'activity-panel';
	const FOLD_FORM = 'activity-fold';

	// With script, folding acts at once and keeps the choice; without it, the form does the same. The
	// button pressed goes away, so the keyboard moves on to the one that undoes it.
	let docked = $derived(saved === 'open');
	let show: HTMLButtonElement | undefined = $state();
	let away: HTMLButtonElement | undefined = $state();
	async function fold(event: SubmitEvent) {
		event.preventDefault();
		docked = !docked;
		keepPreference(ACTIVITY_COOKIE, docked ? 'open' : 'folded');
		await tick();
		(docked ? away : show)?.focus();
		measure();
	}
	const back = $derived(page.url.pathname + page.url.search);

	const here = $derived(resolve('/(app)/documents/[id]', { id: documentId }));
	// The page of its own opens on the changes being looked at here.
	const older = $derived(page.url.searchParams.get('older'));
	const fullPage = $derived(resolve('/(app)/documents/[id]/activity', { id: documentId }));

	// The width, as a share in percent of the page beside the sidebar. app.css works out the width from it
	// and holds it between 22rem and half the page; here it is measured, changed and kept.
	const LEAST_REM = 22;
	const STEP = 2;
	let panel: HTMLElement;
	let share = $state(0);
	let least = $state(0);
	/** How far from the panel's edge the pointer took hold, while it is being dragged. */
	let held = $state<number | null>(null);
	let mounted = $state(false);

	const beside = () => panel.closest('main');
	function measure() {
		const all = beside()?.clientWidth ?? 0;
		if (all === 0 || panel.offsetWidth === 0) return;
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		// Rounded down: app.css makes up the difference, so the least is the usual width exactly.
		least = Math.min(Math.floor((LEAST_REM * rem * 100) / all), MOST_SHARE);
		share = Math.min((panel.offsetWidth * 100) / all, MOST_SHARE);
	}
	onMount(() => {
		mounted = true;
		measure();
	});

	function widen(to: number) {
		share = Math.min(Math.max(to, least), MOST_SHARE);
		// Set by script, which the security policy allows, on the page: its padding goes by it too.
		beside()?.style.setProperty('--activity-share', String(share));
	}
	function widenAndKeep(to: number) {
		widen(Math.round(to));
		keepPreference(ACTIVITY_SHARE_COOKIE, String(Math.max(share, 1)));
	}

	function take(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (event.button !== 0) return;
		measure();
		event.currentTarget.setPointerCapture(event.pointerId);
		held = event.clientX - panel.getBoundingClientRect().left;
	}
	function drag(event: PointerEvent) {
		if (held === null) return;
		const all = beside()?.clientWidth ?? 0;
		if (all === 0) return;
		const edge = event.clientX - held;
		widen(((panel.getBoundingClientRect().right - edge) * 100) / all);
	}
	function letGo() {
		if (held === null) return;
		held = null;
		widenAndKeep(share);
	}
	function press(event: KeyboardEvent) {
		const to = {
			ArrowLeft: share + STEP,
			ArrowRight: share - STEP,
			Home: least,
			End: MOST_SHARE
		}[event.key];
		if (to === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		widenAndKeep(to);
	}

	const round = $derived(
		`group fixed right-5 z-10 inline-flex size-12 items-center justify-center rounded-full bg-ink text-paper shadow-pop transition-colors duration-150 hover:bg-ink/85 [&>svg]:size-5 ${
			editing
				? 'bottom-[calc(max(1rem,env(safe-area-inset-bottom))+var(--floating-bar,5rem)+1rem)] 2xl:bottom-5'
				: 'bottom-[max(1.25rem,env(safe-area-inset-bottom))]'
		}`
	);
	// What the round button says: changes and clashes that wait for this person show on it as a number.
	const forYou = $derived(pending.forYou + pending.clashesForYou);
	const counted = (n: number, what: string) =>
		n === 0 ? [] : [`${n} ${what}${n === 1 ? '' : 's'}`];
	const name = $derived(
		forYou === 0
			? 'Activity'
			: `Activity, ${[
					...counted(pending.forYou, 'change'),
					...counted(pending.clashesForYou, 'conflict')
				].join(' and ')} ${forYou === 1 ? 'waits' : 'wait'} for your answer`
	);
	const iconButton =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
</script>

<svelte:window onresize={measure} />

{#snippet face()}
	<Icon name="activity" />
	{#if forYou > 0}
		<span
			aria-hidden="true"
			class="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-mint px-1 text-xs font-semibold text-black ring-2 ring-paper"
		>
			{forYou > 99 ? '99+' : forYou}
		</span>
	{/if}
	<!-- What it is, under a pointer. Decoration: the button's name says it. -->
	<span
		aria-hidden="true"
		class="pointer-events-none absolute top-1/2 right-full mr-3 -translate-y-1/2 rounded-lg bg-ink px-3 py-2 text-xs whitespace-nowrap text-paper opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100 motion-reduce:transition-none max-md:hidden"
	>
		{name}
	</span>
{/snippet}

<form method="POST" action={resolve('/activity')} id={FOLD_FORM} onsubmit={fold}>
	<input type="hidden" name="back" value={back} />
	<input type="hidden" name="to" value={docked ? 'folded' : 'open'} />
	{#if !docked}
		<button
			type="submit"
			bind:this={show}
			aria-label={name}
			aria-expanded="false"
			aria-controls={PANEL}
			class="{round} max-xl:hidden"
		>
			{@render face()}
		</button>
	{/if}
</form>
<button type="button" popovertarget={PANEL} aria-label={name} class="{round} xl:hidden">
	{@render face()}
</button>

<aside
	popover
	id={PANEL}
	bind:this={panel}
	class="drawer activity"
	data-docked={docked}
	aria-labelledby="activity-heading"
>
	{#if mounted}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			role="separator"
			tabindex="0"
			aria-label="Width of the activity panel"
			aria-orientation="vertical"
			aria-controls={PANEL}
			aria-valuemin={least}
			aria-valuemax={MOST_SHARE}
			aria-valuenow={Math.round(share)}
			aria-valuetext="{Math.round(share)}% of the page"
			title="Drag to widen"
			class="group absolute inset-y-0 left-0 z-10 w-3 cursor-col-resize touch-none outline-none select-none max-xl:hidden"
			onfocus={measure}
			onpointerdown={take}
			onpointermove={drag}
			onlostpointercapture={letGo}
			ondblclick={() => widenAndKeep(least)}
			onkeydown={press}
		>
			<!-- Quiet until pointed at; the line all the way down also shows that the keyboard is on it. -->
			<span
				aria-hidden="true"
				class="absolute inset-y-0 left-0 w-1 transition-colors duration-150 group-hover:bg-line group-focus-visible:bg-accent {held ===
				null
					? ''
					: 'bg-line'}"
			></span>
			<span
				aria-hidden="true"
				class="absolute top-1/2 left-1 h-10 w-1 -translate-y-1/2 rounded-full transition-colors duration-150 group-hover:bg-mute {held ===
				null
					? 'bg-edge'
					: 'bg-mute'}"
			></span>
		</div>
	{/if}

	<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
		<h2 id="activity-heading" class="font-sans text-base font-semibold">Activity</h2>
		<div class="flex items-center gap-2">
			<a
				href="{fullPage}{older ? `?older=${encodeURIComponent(older)}#history` : ''}"
				aria-label="Open the activity on a full page"
				title="Open on a full page"
				class="{iconButton} max-xl:w-auto max-xl:gap-2 max-xl:px-2.5"
			>
				<Icon name="expand" />
				<span class="text-sm font-medium xl:hidden">Full page</span>
			</a>
			<button
				type="button"
				popovertarget={PANEL}
				popovertargetaction="hide"
				aria-label="Close"
				class="{iconButton} xl:hidden"
			>
				<Icon name="close" />
			</button>
			<button
				type="submit"
				form={FOLD_FORM}
				bind:this={away}
				aria-label="Fold the activity panel away"
				title="Fold away"
				class="{iconButton} max-xl:hidden"
			>
				<Icon name="chevron-right" />
			</button>
		</div>
	</div>

	<div class="flex-1 overflow-y-auto pb-10">
		<ActivityLists {history} {pending} {checks} {parts} base={here} />
	</div>
</aside>
