<script lang="ts">
	import { enhance } from '$app/forms';
	import Avatar from '#lib/ui/Avatar.svelte';
	import {
		badge,
		buttonSm,
		dangerSm,
		dangerSolid,
		ghostSm,
		input,
		label,
		panel,
		panelBody,
		panelFoot,
		panelHead,
		panelText,
		panelTitle,
		popover,
		problemBox,
		row,
		rows,
		savedBox,
		selectSm,
		solid,
		summary
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from './submit.svelte.ts';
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
		// A personal link (ADR-0016) is spent once someone has joined with it.
		team.invites.filter(
			(invite) => !invite.withdrawn && !invite.expired && !(invite.email && invite.joined > 0)
		)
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

<div class="space-y-8">
	<section class={panel} aria-labelledby="members-heading">
		<div class={panelHead}>
			<div class="space-y-1">
				<h2 id="members-heading" class={panelTitle}>Members</h2>
				<p class={panelText}>
					{team.members.length}
					{team.members.length === 1 ? 'person' : 'people'}. A person's team role applies to the
					documents in no department.
				</p>
			</div>
		</div>
		<ul role="list" class={rows}>
			{#each team.members as member (member.accountId)}
				{@const departments = departmentNames(member.departmentIds)}
				<li class={row}>
					<div class="flex min-w-0 flex-1 basis-64 items-center gap-3">
						<Avatar name={member.email} />
						<div class="min-w-0">
							<p class="flex flex-wrap items-center gap-x-2 font-medium">
								<span class="truncate">{member.email}</span>
								{#if member.isOwner}<span class={badge}>Owner</span>{/if}
							</p>
							<p class="truncate text-sm text-mute">
								{departments.length ? departments.join(', ') : 'No department'}
							</p>
						</div>
					</div>
					<div class="flex flex-none items-center gap-1.5">
						<form
							method="POST"
							action="?/role"
							use:enhance={submit}
							class="flex items-center gap-1.5"
						>
							<input type="hidden" name="account" value={member.accountId} />
							<label class="sr-only" for="role-{member.accountId}">Role for {member.email}</label>
							<select class={selectSm} id="role-{member.accountId}" name="role">
								{#each team.roles as role (role.id)}
									<option value={role.id} selected={role.id === member.roleId}>{role.name}</option>
								{/each}
							</select>
							<button class={buttonSm} type="submit" disabled={busy.pending}>
								Save <span class="sr-only">role</span>
							</button>
						</form>
						{#if !member.isOwner}
							<details class="relative">
								<summary class="{summary} {dangerSm}">
									Remove <span class="sr-only">{member.email}</span>
								</summary>
								<form
									method="POST"
									action="?/remove"
									use:enhance={submit}
									class="{popover} w-[min(20rem,calc(100vw-2.5rem))] space-y-3 p-4"
								>
									<input type="hidden" name="account" value={member.accountId} />
									<p class="text-sm">
										Remove {member.email} from the team? They lose access and are signed out everywhere.
									</p>
									<button class="{dangerSolid} w-full" type="submit" disabled={busy.pending}>
										Yes, remove {member.email}
									</button>
								</form>
							</details>
						{/if}
					</div>
					{#if form?.where === `role:${member.accountId}` || form?.where === `remove:${member.accountId}`}
						<div class="basis-full">
							{@render note(`role:${member.accountId}`)}
							{@render note(`remove:${member.accountId}`)}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</section>

	<section class={panel} aria-labelledby="invites-heading">
		<div class={panelHead}>
			<div class="space-y-1">
				<h2 id="invites-heading" class={panelTitle}>Invite someone</h2>
				<p class={panelText}>
					Make a link and send it to them. It works for 7 days, once for each person.
				</p>
			</div>
		</div>
		<div class="{panelBody} space-y-4">
			<form
				method="POST"
				action="?/invite"
				use:enhance={submit}
				class="flex flex-wrap items-end gap-3"
			>
				<div class="w-full sm:w-56">
					<label class={label} for="invite-role">Role they get</label>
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
				<div class="space-y-2 rounded-xl bg-hi p-4" role="status">
					<label for="new-link" class="block text-sm font-semibold">Your invite link</label>
					<p class="text-sm">Copy it now: it is shown only this once.</p>
					<div class="flex flex-wrap gap-2">
						<input
							class="{input} flex-1 font-mono text-sm"
							id="new-link"
							value={form.link}
							readonly
						/>
						{#if canCopy}
							<button class={solid} type="button" onclick={() => form?.link && copy(form.link)}>
								{copied ? 'Copied' : 'Copy'}
							</button>
						{/if}
					</div>
				</div>
			{/if}
		</div>

		<div class="border-t border-line">
			<h3 class="px-5 pt-5 pb-1 font-sans text-sm font-semibold text-mute sm:px-7">
				Open invite links
			</h3>
			{#if openInvites.length === 0}
				<p class="px-5 pb-5 text-sm text-mute sm:px-7">None open.</p>
			{:else}
				<ul role="list" class="divide-y divide-line">
					{#each openInvites as invite (invite.id)}
						<li class={row}>
							<span class="flex-1 text-sm">
								{#if invite.email}
									<span class="block font-medium break-all">{invite.email}</span>
									<span class="text-mute">
										{roleName(invite.roleId)}{#if invite.documentTitle}, with “{invite.documentTitle}”{/if}
										· expires {invite.expiresOn}
									</span>
								{:else}
									<span class="font-medium">{roleName(invite.roleId)}</span>
									<span class="text-mute"> · expires {invite.expiresOn}</span>
								{/if}
							</span>
							<form method="POST" action="?/withdraw" use:enhance={submit}>
								<input type="hidden" name="invite" value={invite.id} />
								<button class={ghostSm} type="submit" disabled={busy.pending}>Withdraw</button>
							</form>
							{#if form?.where === `withdraw:${invite.id}`}
								<div class="basis-full">{@render note(`withdraw:${invite.id}`)}</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</section>

	<section class={panel} aria-labelledby="name-heading">
		<form method="POST" action="?/rename" use:enhance={submit}>
			<div class={panelHead}>
				<h2 id="name-heading" class={panelTitle}>Team name</h2>
			</div>
			<div class="{panelBody} space-y-3">
				<label class="sr-only" for="team-name">Name</label>
				<input
					class="{input} sm:max-w-md"
					id="team-name"
					name="name"
					bind:value={teamName}
					autocomplete="off"
				/>
				{@render note('rename')}
			</div>
			<div class={panelFoot}>
				<p class="text-sm text-mute">Everyone in the team sees this name.</p>
				<button class={solid} type="submit" disabled={busy.pending}>Rename team</button>
			</div>
		</form>
	</section>
</div>
