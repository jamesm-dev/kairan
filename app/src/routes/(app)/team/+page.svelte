<script lang="ts">
	import { enhance } from '$app/forms';
	import { oneAtATime } from './submit.svelte.ts';
	import { button, card, input, problemBox, savedBox, solid } from './styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const team = $derived(data.overview);
	// Bound, not a plain value attribute: hydration would put the starting value back over what was typed.
	let teamName = $derived(team.name);
	const { submit, ...busy } = oneAtATime();

	const roleName = (id: string) =>
		team.roles.find((role) => role.id === id)?.name ?? 'Unknown role';
	const departmentNames = (ids: string[]) =>
		team.departments
			.filter((department) => ids.includes(department.id))
			.map((department) => department.name);
	const openInvites = $derived(
		team.invites.filter((invite) => !invite.withdrawn && !invite.expired)
	);

	// Copy needs script: the button appears only once there is some.
	// eslint-disable-next-line svelte/prefer-writable-derived
	let canCopy = $state(false);
	// Set after mount, never during the server render: a derived value would differ between the two.
	$effect(() => {
		canCopy = typeof navigator !== 'undefined' && !!navigator.clipboard;
	});
	let copied = $state(false);
	async function copy(link: string) {
		await navigator.clipboard.writeText(link);
		copied = true;
	}
</script>

{#snippet note(where: string)}
	{#if form?.where === where}
		{#if form.problem}
			<p role="alert" class={problemBox}>{form.problem}</p>
		{:else if form.saved && where !== 'invite'}
			<p role="status" class={savedBox}>Saved.</p>
		{/if}
	{/if}
{/snippet}

<svelte:head>
	<title>Team members · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<section class="{card} space-y-3" aria-labelledby="name-heading">
		<h2 id="name-heading" class="text-[1.375rem]">Team name</h2>
		<form method="POST" action="?/rename" use:enhance={submit} class="space-y-3">
			{@render note('rename')}
			<div>
				<label for="team-name">Name</label>
				<input class={input} id="team-name" name="name" bind:value={teamName} autocomplete="off" />
			</div>
			<button class={button} type="submit" disabled={busy.pending}>Rename team</button>
		</form>
	</section>

	<section class="{card} space-y-4" aria-labelledby="members-heading">
		<h2 id="members-heading" class="text-[1.375rem]">Members</h2>
		<ul role="list" class="space-y-4">
			{#each team.members as member (member.accountId)}
				{@const departments = departmentNames(member.departmentIds)}
				<li class="space-y-3 border-t-2 border-line pt-4 first:border-t-0 first:pt-0">
					<div>
						<p class="font-semibold">
							{member.email}
							{#if member.isOwner}<span class="text-mute">(owner)</span>{/if}
						</p>
						<p class="text-sm text-mute">
							Role: {roleName(member.roleId)} · Departments: {departments.length
								? departments.join(', ')
								: 'none'}
						</p>
					</div>
					<form
						method="POST"
						action="?/role"
						use:enhance={submit}
						class="flex flex-wrap items-end gap-3"
					>
						<input type="hidden" name="account" value={member.accountId} />
						<div>
							<label for="role-{member.accountId}">Role for {member.email}</label>
							<select class={input} id="role-{member.accountId}" name="role">
								{#each team.roles as role (role.id)}
									<option value={role.id} selected={role.id === member.roleId}>{role.name}</option>
								{/each}
							</select>
						</div>
						<button class={button} type="submit" disabled={busy.pending}>Save role</button>
					</form>
					{@render note(`role:${member.accountId}`)}
					{#if !member.isOwner}
						<details class="text-sm">
							<summary class="inline-flex min-h-11 cursor-pointer items-center underline">
								Remove {member.email}
							</summary>
							<form
								method="POST"
								action="?/remove"
								use:enhance={submit}
								class="mt-2 space-y-3 rounded-lg bg-soft p-3"
							>
								<input type="hidden" name="account" value={member.accountId} />
								<p>
									Remove {member.email} from the team? They lose access and are signed out everywhere.
								</p>
								<button class={solid} type="submit" disabled={busy.pending}>
									Yes, remove {member.email}
								</button>
							</form>
						</details>
						{@render note(`remove:${member.accountId}`)}
					{/if}
				</li>
			{/each}
		</ul>
	</section>

	<section class="{card} space-y-4" aria-labelledby="invites-heading">
		<h2 id="invites-heading" class="text-[1.375rem]">Invite someone</h2>
		<p class="text-sm text-mute">
			Make a link and send it to them. It works for 7 days, once for each person.
		</p>

		<form
			method="POST"
			action="?/invite"
			use:enhance={submit}
			class="flex flex-wrap items-end gap-3"
		>
			<div>
				<label for="invite-role">Role they get</label>
				<select class={input} id="invite-role" name="role">
					{#each team.roles as role (role.id)}
						<option value={role.id}>{role.name}</option>
					{/each}
				</select>
			</div>
			<button class={solid} type="submit" disabled={busy.pending}>Create invite link</button>
		</form>
		{@render note('invite')}

		{#if form?.where === 'invite' && form.link}
			<div class="space-y-2 rounded-lg bg-soft p-3" role="status">
				<label for="new-link" class="font-semibold">Your invite link</label>
				<p class="text-sm text-mute">Copy it now: it is shown only this once.</p>
				<div class="flex flex-wrap gap-3">
					<input class="{input} flex-1 font-mono" id="new-link" value={form.link} readonly />
					{#if canCopy}
						<button class={button} type="button" onclick={() => form?.link && copy(form.link)}>
							{copied ? 'Copied' : 'Copy'}
						</button>
					{/if}
				</div>
			</div>
		{/if}

		<h3 class="text-lg">Open invite links</h3>
		{#if openInvites.length === 0}
			<p class="text-mute">None open.</p>
		{:else}
			<ul role="list" class="space-y-3">
				{#each openInvites as invite (invite.id)}
					<li class="flex flex-wrap items-center justify-between gap-3">
						<span>{roleName(invite.roleId)} · expires {invite.expiresOn}</span>
						<form method="POST" action="?/withdraw" use:enhance={submit}>
							<input type="hidden" name="invite" value={invite.id} />
							<button class={button} type="submit" disabled={busy.pending}>Withdraw</button>
						</form>
						{@render note(`withdraw:${invite.id}`)}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>
