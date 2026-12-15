<script lang="ts">
	import { enhance } from '$app/forms';
	import { PERMISSIONS, PERMISSION_LABELS } from '#lib/permissions.ts';
	import type { TeamRole } from '#lib/server/team/index.ts';
	import { button, input, problemBox, savedBox, solid } from '../styles.ts';
	import type { SubmitFunction } from '$app/forms';

	type Answer = { where: string; problem?: string; saved?: boolean } | null | undefined;
	let {
		role = null,
		form,
		submit,
		busy
	}: { role?: TeamRole | null; form: Answer; submit: SubmitFunction; busy: boolean } = $props();

	// svelte-ignore state_referenced_locally
	let ticked: string[] = $state([...(role?.permissions ?? [])]);
	// Bound, not a plain value attribute: hydration would put the starting value back over what was typed.
	let name = $derived(role?.name ?? '');
	const where = $derived(role ? `save:${role.id}` : 'create');
	const id = $derived(role?.id ?? 'new');
	const others = $derived(ticked.some((p) => p !== 'doc:read'));
	const locked = (p: string) => !!role?.builtIn && role.permissions.some((held) => held === p);
</script>

<form
	method="POST"
	action={role ? '?/save' : '?/create'}
	use:enhance={submit}
	class="space-y-3"
	aria-label={role ? `Role ${role.name}` : 'New role'}
>
	{#if role}<input type="hidden" name="role" value={role.id} />{/if}
	{#if form?.where === where}
		{#if form.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form.saved}
			<p role="status" class={savedBox}>Saved.</p>
		{/if}
	{/if}

	{#if !role?.builtIn}
		<div>
			<label for="role-name-{id}">Name</label>
			<input class={input} id="role-name-{id}" name="name" bind:value={name} autocomplete="off" />
		</div>
	{/if}

	<fieldset class="space-y-1">
		<legend class="font-semibold">What this role can do</legend>
		{#each PERMISSIONS as p (p)}
			<div class="flex min-h-11 items-center gap-3">
				{#if locked(p) || (p === 'doc:read' && others)}
					<!-- Disabled boxes are not sent, so the value travels in a hidden field. -->
					<input type="hidden" name="permissions" value={p} />
					<input type="checkbox" id="perm-{id}-{p}" class="size-5" checked disabled />
				{:else}
					<input
						type="checkbox"
						id="perm-{id}-{p}"
						class="size-5"
						name="permissions"
						value={p}
						bind:group={ticked}
					/>
				{/if}
				<label for="perm-{id}-{p}">{PERMISSION_LABELS[p]}</label>
			</div>
		{/each}
		<p class="text-sm text-mute">
			{#if role?.builtIn}
				Built-in role: what it can do can be added to, never taken away.
			{/if}
			Giving a role any permission also lets it read documents.
		</p>
	</fieldset>

	{#if role?.builtIn}
		<div class="flex items-start gap-3">
			<input
				type="checkbox"
				id="understood-{id}"
				class="mt-2 size-5"
				name="understood"
				value="yes"
			/>
			<label for="understood-{id}">
				Only needed if you add something. I understand this can never be taken back
			</label>
		</div>
	{/if}

	<button class={role ? button : solid} type="submit" disabled={busy}>
		{role ? 'Save role' : 'Create role'}
	</button>
</form>
