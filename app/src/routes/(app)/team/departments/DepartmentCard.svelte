<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import type { TeamDepartment, TeamMember, TeamRole } from '#lib/server/team/index.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import {
		button,
		buttonSm,
		chip,
		dangerSm,
		ghostSm,
		input,
		label,
		panel,
		panelFoot,
		panelHead,
		panelText,
		panelTitle,
		problemBox,
		savedBox,
		selectSm
	} from '#lib/ui/styles.ts';

	type Answer = { where?: string; problem?: string; saved?: boolean } | null | undefined;
	let {
		department,
		members,
		roles,
		form,
		submit,
		busy
	}: {
		department: TeamDepartment;
		members: TeamMember[];
		roles: TeamRole[];
		form: Answer;
		submit: SubmitFunction;
		busy: boolean;
	} = $props();

	// Bound, not a plain value attribute: hydration would put the starting value back over what was typed.
	// Derived, so after a save (which resets the form) it follows the department's saved name again.
	let name = $derived(department.name);

	const emailOf = (id: string) =>
		members.find((member) => member.accountId === id)?.email ?? 'Former member';
	const outside = $derived(members.filter((m) => !department.memberIds.includes(m.accountId)));
	const roleName = $derived(roles.find((r) => r.id === department.roleId)?.name ?? 'Unknown role');
	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const sectionTitle = 'font-sans text-sm font-semibold text-mute';
</script>

{#snippet note(where: string)}
	{#if form?.where === where}
		{#if form.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form.saved}
			<p role="status" class={savedBox}>Saved.</p>
		{/if}
	{/if}
{/snippet}

<section class={panel} aria-labelledby="dep-{department.id}">
	<div class={panelHead}>
		<div class="flex min-w-0 items-center gap-3">
			<Avatar name={department.name} kind="department" />
			<div class="min-w-0">
				<h2 id="dep-{department.id}" class="{panelTitle} truncate">{department.name}</h2>
				<p class={panelText}>
					{count(department.memberIds.length, 'member', 'members')} ·
					{count(department.documents.length, 'document', 'documents')}
				</p>
			</div>
		</div>
		<span class={chip}>Role: {roleName}</span>
	</div>

	<div class="grid border-t border-line md:grid-cols-2 md:divide-x md:divide-line">
		<div class="space-y-4 px-5 py-6 sm:px-7">
			<h3 class={sectionTitle}>Members</h3>
			{#if department.memberIds.length === 0}
				<p class="text-sm text-mute">Nobody yet.</p>
			{:else}
				<ul role="list" class="space-y-2">
					{#each department.memberIds as accountId (accountId)}
						<li class="flex items-center gap-3">
							<Avatar name={emailOf(accountId)} size="sm" />
							<span class="min-w-0 flex-1 truncate text-sm">{emailOf(accountId)}</span>
							<form method="POST" action="?/remove" use:enhance={submit}>
								<input type="hidden" name="department" value={department.id} />
								<input type="hidden" name="account" value={accountId} />
								<!-- Named in a label, not in hidden text: the email is already said beside it. -->
								<button
									class={ghostSm}
									type="submit"
									disabled={busy}
									aria-label="Remove {emailOf(accountId)} from {department.name}"
								>
									Remove
								</button>
							</form>
						</li>
					{/each}
				</ul>
			{/if}
			{#if outside.length > 0}
				<form
					method="POST"
					action="?/add"
					use:enhance={submit}
					class="flex items-center gap-1.5 pt-1"
				>
					<input type="hidden" name="department" value={department.id} />
					<label class="sr-only" for="add-{department.id}">Add a member</label>
					<select class="{selectSm} min-w-0 flex-1" id="add-{department.id}" name="account">
						{#each outside as member (member.accountId)}
							<option value={member.accountId}>{member.email}</option>
						{/each}
					</select>
					<button class={buttonSm} type="submit" disabled={busy}>
						Add <span class="sr-only">to {department.name}</span>
					</button>
				</form>
			{/if}
			{@render note(`members:${department.id}`)}
		</div>

		<div class="space-y-4 border-t border-line px-5 py-6 sm:px-7 md:border-t-0">
			<h3 class={sectionTitle}>Documents</h3>
			{#if department.documents.length === 0}
				<p class="text-sm text-mute">
					None placed here. Place a document from the document itself.
				</p>
			{:else}
				<ul role="list" class="space-y-2">
					{#each department.documents as doc (doc.id)}
						<li>
							<a
								class="-mx-2 block truncate rounded-md px-2 py-1 text-sm hover:bg-soft"
								href={resolve('/(app)/documents/[id]', { id: doc.id })}
							>
								{doc.title}
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>

	<form
		method="POST"
		action="?/update"
		use:enhance={submit}
		class="grid gap-4 border-t border-line px-5 py-6 sm:grid-cols-[1fr_12rem_auto] sm:items-end sm:px-7"
	>
		<input type="hidden" name="department" value={department.id} />
		<div>
			<label class={label} for="dep-name-{department.id}">Name</label>
			<input
				class={input}
				id="dep-name-{department.id}"
				name="name"
				bind:value={name}
				autocomplete="off"
			/>
		</div>
		<div>
			<label class={label} for="dep-role-{department.id}">Role</label>
			<select class={input} id="dep-role-{department.id}" name="role">
				{#each roles as role (role.id)}
					<option value={role.id} selected={role.id === department.roleId}>{role.name}</option>
				{/each}
			</select>
		</div>
		<button class={button} type="submit" disabled={busy}>Save</button>
		<div class="empty:hidden sm:col-span-3">{@render note(`update:${department.id}`)}</div>
	</form>

	<form method="POST" action="?/delete" use:enhance={submit} class={panelFoot}>
		<input type="hidden" name="department" value={department.id} />
		<p class="text-sm text-mute">
			{#if department.documentCount > 0}
				{count(department.documentCount, 'document', 'documents')} placed here. It cannot be deleted until
				they are moved.
			{:else}
				Everyone in it keeps their team role.
			{/if}
		</p>
		<button class={dangerSm} type="submit" disabled={busy}>Delete {department.name}</button>
		<div class="basis-full empty:hidden">{@render note(`delete:${department.id}`)}</div>
	</form>
</section>
