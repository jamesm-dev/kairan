<script lang="ts">
	import { enhance } from '$app/forms';
	import { PERMISSIONS, PERMISSION_LABELS } from '#lib/permissions.ts';
	import type { TeamRole } from '#lib/server/team/index.ts';
	import {
		dangerSm,
		label,
		panelInput,
		problemBox,
		savedBox,
		softInput,
		solid
	} from '#lib/ui/styles.ts';
	import type { SubmitFunction } from '$app/forms';

	type Answer = { where: string; problem?: string; saved?: boolean } | null | undefined;
	/**
	 * A role's form: its name, what it can do, and its buttons. `deleteForm` names the form (outside this
	 * one: forms cannot nest) that the Delete button beside Save submits.
	 */
	let {
		role = null,
		form,
		submit,
		busy,
		deleteForm = null
	}: {
		role?: TeamRole | null;
		form: Answer;
		submit: SubmitFunction;
		busy: boolean;
		deleteForm?: string | null;
	} = $props();

	// svelte-ignore state_referenced_locally
	let ticked: string[] = $state([...(role?.permissions ?? [])]);
	// Bound, not a plain value attribute: hydration would put the starting value back over what was typed.
	let name = $derived(role?.name ?? '');
	const where = $derived(role ? `save:${role.id}` : 'create');
	const id = $derived(role?.id ?? 'new');
	const others = $derived(ticked.some((p) => p !== 'doc:read'));
	const locked = (p: string) => !!role?.builtIn && role.permissions.some((held) => held === p);
	// What is ticked turns mint. A role that exists lies on a soft panel, the new one on the open page.
	const tile = $derived(
		`flex min-h-12 items-center gap-3 rounded-xl px-4 text-sm transition-colors duration-150 has-checked:bg-hi ${role ? 'bg-paper' : 'bg-soft'}`
	);
</script>

<form
	method="POST"
	action={role ? '?/save' : '?/create'}
	use:enhance={submit}
	aria-label={role ? `Role ${role.name}` : 'New role'}
	class="space-y-5"
>
	{#if role}<input type="hidden" name="role" value={role.id} />{/if}
	<div class="space-y-5">
		{#if form?.where === where}
			{#if form.problem}
				<p role="alert" class={problemBox}>{form.problem}</p>
			{:else if form.saved}
				<p role="status" class={savedBox}>Saved.</p>
			{/if}
		{/if}
		{#if role && form?.where === `delete:${role.id}` && form.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{/if}

		{#if !role?.builtIn}
			<div class="sm:max-w-md">
				<label class={label} for="role-name-{id}">Name</label>
				<input
					class={role ? panelInput : softInput}
					id="role-name-{id}"
					name="name"
					bind:value={name}
					autocomplete="off"
				/>
			</div>
		{/if}

		<fieldset class="space-y-2">
			<legend class="mb-2 text-sm font-medium">What this role can do</legend>
			<div class="grid gap-2 sm:grid-cols-2">
				{#each PERMISSIONS as p (p)}
					{#if locked(p) || (p === 'doc:read' && others)}
						<!-- Disabled boxes are not sent, so the value travels in a hidden field. -->
						<input type="hidden" name="permissions" value={p} />
						<label class="{tile} text-mute" for="perm-{id}-{p}">
							<input
								type="checkbox"
								id="perm-{id}-{p}"
								class="size-4 flex-none accent-current"
								checked
								disabled
							/>
							{PERMISSION_LABELS[p]}
						</label>
					{:else}
						<label class="{tile} cursor-pointer hover:bg-hi/60" for="perm-{id}-{p}">
							<input
								type="checkbox"
								id="perm-{id}-{p}"
								class="size-4 flex-none accent-current"
								name="permissions"
								value={p}
								bind:group={ticked}
							/>
							{PERMISSION_LABELS[p]}
						</label>
					{/if}
				{/each}
			</div>
			<p class="text-xs text-mute">
				{#if role?.builtIn}
					Built-in role: what it can do can be added to, never taken away.
				{/if}
				Giving a role any permission also lets it read documents.
			</p>
		</fieldset>

		{#if role?.builtIn}
			<label class="flex items-start gap-3 text-sm" for="understood-{id}">
				<input
					type="checkbox"
					id="understood-{id}"
					class="mt-1 size-4 flex-none accent-current"
					name="understood"
					value="yes"
				/>
				<span>Only needed if you add something. I understand this can never be taken back</span>
			</label>
		{/if}
	</div>

	<div class="flex flex-wrap items-center justify-between gap-3">
		{#if deleteForm && role}
			<button class="{dangerSm} -ml-3" type="submit" form={deleteForm} disabled={busy}>
				Delete {role.name}
			</button>
		{:else}
			<span></span>
		{/if}
		<button class={solid} type="submit" disabled={busy}>
			{role ? 'Save role' : 'Create role'}
		</button>
	</div>
</form>
