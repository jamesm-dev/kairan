<script lang="ts">
	import { enhance } from '$app/forms';
	import { oneAtATime } from '../submit.svelte.ts';
	import { button, card, input, problemBox, savedBox, solid } from '../styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const team = $derived(data.overview);
	const { submit, ...busy } = oneAtATime();

	const memberLabel = (id: string) =>
		team.members.find((member) => member.accountId === id)?.email ?? 'Former member';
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

{#snippet roleSelect(id: string, chosen: string)}
	<select class={input} {id} name="role">
		{#each team.roles as role (role.id)}
			<option value={role.id} selected={role.id === chosen}>{role.name}</option>
		{/each}
	</select>
{/snippet}

<svelte:head>
	<title>Team departments · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<p class="text-mute">
		A department groups people. Everyone in it gets the department's role on the documents placed in
		it.
	</p>

	{#each team.departments as department (department.id)}
		{@const outside = team.members.filter((m) => !department.memberIds.includes(m.accountId))}
		<section class="{card} space-y-4" aria-labelledby="dep-{department.id}">
			<h2 id="dep-{department.id}" class="text-[1.375rem]">{department.name}</h2>

			<form
				method="POST"
				action="?/update"
				use:enhance={submit}
				class="flex flex-wrap items-end gap-3"
			>
				<input type="hidden" name="department" value={department.id} />
				<div>
					<label for="dep-name-{department.id}">Name</label>
					<input
						class={input}
						id="dep-name-{department.id}"
						name="name"
						value={department.name}
						autocomplete="off"
					/>
				</div>
				<div>
					<label for="dep-role-{department.id}">Role</label>
					{@render roleSelect(`dep-role-${department.id}`, department.roleId)}
				</div>
				<button class={button} type="submit" disabled={busy.pending}>Save</button>
			</form>
			{@render note(`update:${department.id}`)}

			<div class="space-y-2">
				<h3 class="text-lg">Members</h3>
				{#if department.memberIds.length === 0}
					<p class="text-mute">Nobody yet.</p>
				{:else}
					<ul role="list" class="space-y-2">
						{#each department.memberIds as accountId (accountId)}
							<li class="flex flex-wrap items-center justify-between gap-3">
								<span>{memberLabel(accountId)}</span>
								<form method="POST" action="?/remove" use:enhance={submit}>
									<input type="hidden" name="department" value={department.id} />
									<input type="hidden" name="account" value={accountId} />
									<button class={button} type="submit" disabled={busy.pending}>
										Take {memberLabel(accountId)} out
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
						class="flex flex-wrap items-end gap-3"
					>
						<input type="hidden" name="department" value={department.id} />
						<div>
							<label for="add-{department.id}">Add a member</label>
							<select class={input} id="add-{department.id}" name="account">
								{#each outside as member (member.accountId)}
									<option value={member.accountId}>{member.email}</option>
								{/each}
							</select>
						</div>
						<button class={button} type="submit" disabled={busy.pending}>
							Add to {department.name}
						</button>
					</form>
				{/if}
				{@render note(`members:${department.id}`)}
			</div>

			<form method="POST" action="?/delete" use:enhance={submit} class="space-y-3">
				<input type="hidden" name="department" value={department.id} />
				{#if department.documentCount > 0}
					<p class="text-sm text-mute">
						{department.documentCount} document{department.documentCount === 1 ? '' : 's'} placed here.
						It cannot be deleted until they are moved.
					</p>
				{/if}
				{@render note(`delete:${department.id}`)}
				<button class={button} type="submit" disabled={busy.pending}>
					Delete {department.name}
				</button>
			</form>
		</section>
	{:else}
		<p class="text-mute">No departments yet.</p>
	{/each}

	<section class="{card} space-y-3" aria-labelledby="new-dep">
		<h2 id="new-dep" class="text-[1.375rem]">Make a department</h2>
		<form
			method="POST"
			action="?/create"
			use:enhance={submit}
			class="flex flex-wrap items-end gap-3"
		>
			<div>
				<label for="new-dep-name">Name</label>
				<input class={input} id="new-dep-name" name="name" autocomplete="off" />
			</div>
			<div>
				<label for="new-dep-role">Role</label>
				{@render roleSelect('new-dep-role', team.roles[0]?.id ?? '')}
			</div>
			<button class={solid} type="submit" disabled={busy.pending}>Create department</button>
		</form>
		{@render note('create')}
	</section>
</div>
