<script lang="ts">
	import { ACTIVITY_SHARE_COOKIE, MOST_SHARE } from '#lib/activity.ts';
	import { keepPreference } from '#lib/preference.ts';

	/**
	 * The left edge of a panel at the right of a document, dragged to widen it: the activity panel and the
	 * side peek beside the text share one width (ADR-0018). The width is a share in percent of the page beside
	 * the sidebar; app.css works it out (`--activity-width`) and holds it between 22rem and half that page.
	 * Here it is measured, changed and kept, in a cookie the server reads for the first paint. Arrow keys
	 * widen it too, Home and End go to the least and the most, and a double click puts it back.
	 */
	let {
		panel,
		controls,
		label,
		class: shown = ''
	}: {
		/** The panel whose left edge this is. */
		panel: HTMLElement | undefined;
		/** Its id. */
		controls: string;
		label: string;
		/** Where it is offered, e.g. `max-xl:hidden`. */
		class?: string;
	} = $props();

	const LEAST_REM = 22;
	const STEP = 2;
	let share = $state(0);
	let least = $state(0);
	/** How far from the panel's edge the pointer took hold, while it is being dragged. */
	let held = $state<number | null>(null);

	const beside = () => panel?.closest('main');
	function measure() {
		const all = beside()?.clientWidth ?? 0;
		if (!panel || all === 0 || panel.offsetWidth === 0) return;
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		// Rounded down: app.css makes up the difference, so the least is the usual width exactly.
		least = Math.min(Math.floor((LEAST_REM * rem * 100) / all), MOST_SHARE);
		share = Math.min((panel.offsetWidth * 100) / all, MOST_SHARE);
	}
	// Only with script, which it needs. Measured again whenever the panel's width changes: docked, folded,
	// or the window resized.
	let mounted = $state(false);
	$effect(() => {
		mounted = true;
		if (!panel) return;
		measure();
		const watch = new ResizeObserver(measure);
		watch.observe(panel);
		return () => watch.disconnect();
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
		if (event.button !== 0 || !panel) return;
		measure();
		event.currentTarget.setPointerCapture(event.pointerId);
		held = event.clientX - panel.getBoundingClientRect().left;
	}
	function drag(event: PointerEvent) {
		if (held === null || !panel) return;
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
</script>

{#if mounted}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		role="separator"
		tabindex="0"
		aria-label={label}
		aria-orientation="vertical"
		aria-controls={controls}
		aria-valuemin={least}
		aria-valuemax={MOST_SHARE}
		aria-valuenow={Math.round(share)}
		aria-valuetext="{Math.round(share)}% of the page"
		title="Drag to widen"
		class="group absolute inset-y-0 left-0 z-10 w-3 cursor-col-resize touch-none outline-none select-none {shown}"
		onfocus={measure}
		onpointerdown={take}
		onpointermove={drag}
		onlostpointercapture={letGo}
		ondblclick={() => widenAndKeep(least)}
		onkeydown={press}
		data-held={held === null ? undefined : ''}
	>
		<!-- Quiet until pointed at; the line all the way down also shows that the keyboard is on it. Held,
		     the lines stay shown (`data-held`), with classes that stay as written: less script. -->
		<span
			aria-hidden="true"
			class="absolute inset-y-0 left-0 w-1 transition-colors duration-150 group-hover:bg-line group-focus-visible:bg-accent group-data-held:bg-line"
		></span>
		<span
			aria-hidden="true"
			class="absolute top-1/2 left-1 h-10 w-1 -translate-y-1/2 rounded-full bg-edge transition-colors duration-150 group-hover:bg-mute group-data-held:bg-mute"
		></span>
	</div>
{/if}
