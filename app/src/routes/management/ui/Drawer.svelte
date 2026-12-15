<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { useCtx } from '../ctx.ts';
	import { cls } from './styles.ts';

	/** The one drawer: the task drawer and the create form both use it. A modal dialog. */
	let {
		label,
		onclose,
		children,
		status
	}: { label: string; onclose: () => void; children: Snippet; status?: Snippet } = $props();

	const ctx = useCtx();
	let panel = $state<HTMLElement>();
	const titleId = 'drawer-title';

	onMount(() => {
		const opener = ctx.opener() ?? (document.activeElement as HTMLElement | null);
		document.body.classList.add('mgmt-locked');
		panel?.focus();
		return () => {
			document.body.classList.remove('mgmt-locked');
			if (opener?.isConnected) opener.focus();
		};
	});

	const FOCUSABLE =
		'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.stopPropagation();
			onclose();
			return;
		}
		if (event.key !== 'Tab' || !panel) return;
		// Focus wraps at both ends of the panel's focusable set.
		const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
		const first = items[0];
		const last = items[items.length - 1];
		if (!first || !last) return;
		const active = document.activeElement;
		if (event.shiftKey && (active === first || active === panel)) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && active === last) {
			event.preventDefault();
			first.focus();
		}
	}
</script>

<button type="button" class="drawer-backdrop" tabindex="-1" aria-label="Close" onclick={onclose}
></button>
<div
	bind:this={panel}
	class="drawer-panel"
	role="dialog"
	aria-modal="true"
	aria-labelledby={titleId}
	tabindex="-1"
	onkeydown={keydown}
>
	<!-- The padding lives on the sticky header, so the title keeps its spacing when it sticks. -->
	<header class="sticky top-0 z-[1] border-b border-line bg-paper px-6 pt-6 pb-2">
		<!-- A grab handle says "sheet" on a phone; from 768px the drawer is a side panel and drops it. -->
		<span aria-hidden="true" class="mx-auto -mt-3 mb-3 block h-1 w-9 rounded-full bg-line md:hidden"
		></span>
		<div class="flex items-start justify-between gap-3">
			<h2 id={titleId} class="text-[1.05rem]">{label}</h2>
			<button type="button" class={cls.action} aria-label="Close" onclick={onclose}>×</button>
		</div>
		<!-- One polite live region: an error, or a brief confirmation. In the sticky header it stays in
		     view after a save far down the drawer, and its reserved line moves nothing when it fills. -->
		{@render status?.()}
	</header>
	<div class="flex flex-col gap-6 p-6 pb-12">
		{@render children()}
	</div>
</div>
