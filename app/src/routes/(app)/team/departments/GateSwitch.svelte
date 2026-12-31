<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { TeamRole } from '#lib/server/team/index.ts';
	import { problemBox } from '#lib/ui/styles.ts';

	/**
	 * The approval gate (ADR-0018), for one department's documents or for those open to the whole team:
	 * on, a change waits until the people who may approve have had their say. Off until the owner turns
	 * it on. A form, so it works without script.
	 */
	let {
		id,
		department,
		on,
		elsewhere = 0,
		holders,
		roles,
		form,
		submit,
		busy
	}: {
		id: string;
		/** Null: the documents in no department, open to the whole team. */
		department: string | null;
		on: boolean;
		/** How many of the documents are also in another department where it is on, so it counts for them too. */
		elsewhere?: number;
		/** The role each person here holds on the documents. */
		holders: string[];
		roles: TeamRole[];
		form: { where?: string; problem?: string } | null | undefined;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	const allows = $derived(
		new Set(roles.filter((r) => r.permissions.includes('doc:approve')).map((r) => r.id))
	);
	const approvers = $derived(holders.filter((roleId) => allows.has(roleId)).length);
</script>

<form
	method="POST"
	action="?/gate"
	use:enhance={submit}
	class="flex items-start justify-between gap-x-6 gap-y-2"
>
	<input type="hidden" name="department" value={department ?? ''} />
	<input type="hidden" name="to" value={on ? 'off' : 'on'} />
	<div class="min-w-0">
		<p id="{id}-name" class="text-sm font-semibold">Changes need approval</p>
		<p id="{id}-line" class="mt-0.5 max-w-prose text-sm leading-relaxed text-mute">
			{#if !on}
				Off: a change is official as soon as someone submits it.
				{#if elsewhere > 0}
					Except in {elsewhere === 1 ? '1 document' : `${elsewhere} documents`} also placed in a department
					where this is on.
				{/if}
			{:else if approvers > 0}
				On: a change waits while the people who can approve here ({approvers}) agree or object. No
				response counts as agreeing, and more than half have to object to send it back.
			{:else}
				<span class="text-warn">
					On, but nobody here has a role that can approve, so changes are still official at once.
				</span>
				{department === null
					? 'Give someone a role that can, such as Approver.'
					: 'Give this department a role that can, such as Approver, or add someone to it.'}
			{/if}
		</p>
		{#if form?.where === `gate:${department ?? ''}` && form.problem}
			<p role="alert" class="mt-3 {problemBox}">{form.problem}</p>
		{/if}
	</div>
	<button
		type="submit"
		role="switch"
		aria-checked={on}
		aria-labelledby="{id}-name"
		aria-describedby="{id}-line"
		disabled={busy}
		class="relative mt-0.5 inline-flex h-6 w-11 flex-none items-center rounded-full p-0.5 transition-colors duration-150 before:absolute before:-inset-2.5 before:content-[''] disabled:opacity-60 {on
			? 'bg-accent'
			: 'bg-edge'}"
	>
		<span
			aria-hidden="true"
			class="size-5 rounded-full bg-paper shadow-sm transition-transform duration-150 motion-reduce:transition-none {on
				? 'translate-x-5'
				: 'translate-x-0'}"
		></span>
	</button>
</form>
