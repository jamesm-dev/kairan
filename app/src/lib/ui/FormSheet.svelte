<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance as enhanceForm, type SubmitFunction } from '$app/forms';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { dangerSolidLg, problemBox, solidLg } from '#lib/ui/styles.ts';

	/**
	 * One form in a sheet, anywhere in the app: a sheet from the bottom on a phone and in the middle from `sm`
	 * up, with the fields in `children` and one button at the foot. Opened by any button whose
	 * `popovertarget` is `id`, so it works without script. It posts to `action` as a plain form; `enhance`
	 * answers it in place instead, and the sheet closes once the answer is a success: the page around it says
	 * so. `reopen` opens it again for an answer that came back to it (a refusal), when the page loads.
	 */
	let {
		id,
		title,
		line,
		action,
		button,
		danger = false,
		enhance,
		pending = false,
		problem,
		reopen = false,
		onsubmit,
		sheet = $bindable(),
		children
	}: {
		id: string;
		title: string;
		line?: string;
		action: string;
		/** The words on the button that sends it. */
		button: string;
		/** For something that cannot be undone: the button is red. */
		danger?: boolean;
		enhance?: SubmitFunction;
		/** A request is on its way: nothing can be sent twice. */
		pending?: boolean;
		/** What went wrong with the whole form, shown above the button. */
		problem?: string | null;
		reopen?: boolean;
		onsubmit?: (event: SubmitEvent) => void;
		sheet?: HTMLElement;
		children: Snippet;
	} = $props();

	/** `use:enhance`, only for a form that asked for it; a success closes the sheet. */
	function maybeEnhance(form: HTMLFormElement, submit: SubmitFunction | undefined) {
		if (!submit) return undefined;
		return enhanceForm(form, async (input) => {
			const after = await submit(input);
			return async (answer) => {
				if (after) await after(answer);
				else await answer.update();
				if (answer.result.type === 'success') sheet?.hidePopover();
			};
		});
	}
</script>

<Sheet {id} {title} {line} {reopen} bind:sheet>
	<form
		method="POST"
		{action}
		use:maybeEnhance={enhance}
		{onsubmit}
		novalidate
		autocomplete="off"
		class="flex min-h-0 flex-1 flex-col"
	>
		<div class="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6">
			<fieldset disabled={pending} class="min-w-0 space-y-4">
				{@render children()}
				{#if problem}
					<p role="alert" class={problemBox}>{problem}</p>
				{/if}
			</fieldset>
		</div>
		<div class="flex-none border-t border-line px-6 py-4">
			<button class="{danger ? dangerSolidLg : solidLg} w-full" type="submit" disabled={pending}>
				{button}
			</button>
		</div>
	</form>
</Sheet>
