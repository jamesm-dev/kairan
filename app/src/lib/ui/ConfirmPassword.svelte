<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance as enhanceForm, type SubmitFunction } from '$app/forms';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { dangerSolidLg, input, problemBox, solidLg } from '#lib/ui/styles.ts';

	/**
	 * "Type your password to go on", anywhere in the app: a sheet from the bottom on a phone and in the middle
	 * from `sm` up, holding one form with the password and one button. Opened by any button whose
	 * `popovertarget` is `id`, so it works without script. What confirming does goes in `children`, above the
	 * field. The form posts to `action` as a plain form; `enhance` answers it in place instead.
	 *
	 * `download`: the answer is a file, so the page stays where it is. Once the browser has taken the form, the
	 * sheet closes and the password is cleared, so it does not wait on the screen.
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
		download = false,
		problem,
		fieldProblem,
		reopen = false,
		sheet = $bindable(),
		children
	}: {
		id: string;
		title: string;
		line?: string;
		action: string;
		/** The words on the button that confirms. */
		button: string;
		/** For something that cannot be undone: the button is red. */
		danger?: boolean;
		enhance?: SubmitFunction;
		/** A request is on its way: nothing can be sent twice. */
		pending?: boolean;
		download?: boolean;
		/** What went wrong with the whole form. */
		problem?: string | null;
		/** What is wrong with the password itself, said under the field. */
		fieldProblem?: string | null;
		reopen?: boolean;
		sheet?: HTMLElement;
		children?: Snippet;
	} = $props();

	const field = $derived(`${id}-password`);

	/** `use:enhance`, only for a form that asked for it. */
	function maybeEnhance(form: HTMLFormElement, submit: SubmitFunction | undefined) {
		return submit ? enhanceForm(form, submit) : undefined;
	}

	function sent(event: SubmitEvent) {
		if (!download) return;
		const form = event.currentTarget as HTMLFormElement;
		// The browser reads the form after this event: clear it only on the next turn.
		setTimeout(() => {
			form.reset();
			sheet?.hidePopover();
		});
	}
</script>

<Sheet {id} {title} {line} {reopen} bind:sheet>
	<form
		method="POST"
		{action}
		use:maybeEnhance={enhance}
		onsubmit={sent}
		novalidate
		autocomplete="off"
		class="flex min-h-0 flex-1 flex-col"
	>
		<div class="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6">
			<fieldset disabled={pending} class="min-w-0 space-y-4">
				{@render children?.()}
				{#if problem}
					<p role="alert" class={problemBox}>{problem}</p>
				{/if}
				<div>
					<label for={field}>Your password, to confirm</label>
					<input
						class={input}
						id={field}
						name="password"
						type="password"
						autocomplete="current-password"
						required
						aria-invalid={fieldProblem ? 'true' : undefined}
						aria-describedby={fieldProblem ? `${field}-error` : undefined}
					/>
					{#if fieldProblem}
						<p id="{field}-error" class="mt-1 text-sm text-red">{fieldProblem}</p>
					{/if}
				</div>
			</fieldset>
		</div>
		<div class="flex-none border-t border-line px-6 py-4">
			<button class="{danger ? dangerSolidLg : solidLg} w-full" type="submit" disabled={pending}>
				{button}
			</button>
		</div>
	</form>
</Sheet>
