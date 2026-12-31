<script lang="ts">
	import { enhance } from '$app/forms';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import SoftSelect from '#lib/ui/SoftSelect.svelte';
	import {
		dangerSolid,
		label,
		panelInput,
		panelText,
		panelTitle,
		popover,
		problemBox,
		savedBox,
		softInput,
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
	// Which link was copied last: a new link shown, or a different button, starts again as "Copy".
	let copiedLink = $state('');
	async function copy(link: string) {
		await navigator.clipboard.writeText(link);
		copiedLink = link;
	}

	// A row turns soft under the pointer, so what lies on it turns the colour of the page.
	const row =
		'group -mx-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl px-3 py-3 transition-colors duration-150 hover:bg-soft sm:-mx-4 sm:px-4';
	const rowButton =
		'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50';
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

<div class="space-y-14">
	<section class="space-y-4" aria-labelledby="members-heading">
		<div class="space-y-1">
			<h2 id="members-heading" class={panelTitle}>Members</h2>
			<p class={panelText}>
				{team.members.length}
				{team.members.length === 1 ? 'person' : 'people'}. A person's team role applies to the
				documents in no department.
			</p>
		</div>
		<ul role="list" class="space-y-1">
			{#each team.members as member (member.accountId)}
				{@const departments = departmentNames(member.departmentIds)}
				<li class={row}>
					<div class="flex min-w-0 flex-1 basis-64 items-center gap-4">
						<Avatar name={member.email} size="lg" />
						<div class="min-w-0">
							<p class="flex flex-wrap items-center gap-x-2 text-[1.0625rem] font-semibold">
								<span class="truncate">{member.email}</span>
								{#if member.isOwner}
									<span
										class="inline-flex items-center rounded-full bg-soft px-2.5 py-0.5 text-xs font-medium text-mute group-hover:bg-panel"
									>
										Owner
									</span>
								{/if}
							</p>
							<p class="mt-0.5 truncate text-sm text-mute">
								{departments.length ? departments.join(', ') : 'No department'}
							</p>
						</div>
					</div>
					<!-- It may shrink, and a long role name is cut short, so the row never runs off a phone. -->
					<div class="flex max-w-full min-w-0 items-center gap-1.5 max-sm:pl-15">
						<form
							method="POST"
							action="?/role"
							use:enhance={submit}
							class="flex min-w-0 items-center gap-1.5"
						>
							<input type="hidden" name="account" value={member.accountId} />
							<label class="sr-only" for="role-{member.accountId}">Role for {member.email}</label>
							<SoftSelect
								on="row"
								small
								class="max-w-48 min-w-0"
								id="role-{member.accountId}"
								name="role"
							>
								{#each team.roles as role (role.id)}
									<option value={role.id} selected={role.id === member.roleId}>{role.name}</option>
								{/each}
							</SoftSelect>
							<button
								class="{rowButton} bg-soft group-hover:bg-panel hover:bg-hi"
								type="submit"
								disabled={busy.pending}
							>
								Save <span class="sr-only">role</span>
							</button>
						</form>
						{#if !member.isOwner}
							<details class="relative">
								<summary class="{summary} {rowButton} text-mute hover:bg-red/10 hover:text-red">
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
						{:else}
							<!-- As wide as Remove, so every row's list and Save stand in one column. -->
							<span aria-hidden="true" class="invisible {rowButton} max-sm:hidden">Remove</span>
						{/if}
					</div>
					{#if !member.isOwner}
						{@const open = data.resets[member.accountId]}
						<div
							class="flex basis-full flex-wrap items-center gap-2 text-sm max-sm:pl-15 sm:pl-[3.75rem]"
						>
							{#if open}
								<span class="text-mute">
									Access reset link {open.expired ? 'ended' : 'open until'}
									{open.until}{open.expired ? '' : '.'}
								</span>
								<form method="POST" action="?/withdrawReset" use:enhance={submit}>
									<input type="hidden" name="account" value={member.accountId} />
									<button
										class="{rowButton} text-mute hover:bg-panel hover:text-ink"
										type="submit"
										disabled={busy.pending}
									>
										Withdraw <span class="sr-only">the reset link for {member.email}</span>
									</button>
								</form>
							{/if}
							<form method="POST" action="?/resetAccess" use:enhance={submit}>
								<input type="hidden" name="account" value={member.accountId} />
								<button
									class="{rowButton} bg-soft group-hover:bg-panel hover:bg-hi"
									type="submit"
									disabled={busy.pending}
								>
									{open ? 'Make a new link' : 'Reset access'}
									<span class="sr-only">for {member.email}</span>
								</button>
							</form>
						</div>
					{/if}
					{#if form?.where === `reset:${member.accountId}`}
						<div class="basis-full">
							{#if form.problem}
								<p role="alert" class={problemBox}>{form.problem}</p>
							{:else if form.link}
								<div class="space-y-2 rounded-2xl bg-hi p-5" role="status">
									<label for="reset-link-{member.accountId}" class="block text-sm font-semibold">
										Access reset link for {member.email}
									</label>
									<p class="text-sm">
										Give it to them yourself. It works once, for 24 hours, and signs them out
										everywhere. Copy it now: it is shown only this once.
									</p>
									<div class="flex flex-wrap gap-2">
										<input
											class="{panelInput} flex-1 font-mono text-sm"
											id="reset-link-{member.accountId}"
											value={form.link}
											readonly
										/>
										{#if canCopy}
											<button
												class={solid}
												type="button"
												onclick={() => form?.link && copy(form.link)}
											>
												{copiedLink === form?.link ? 'Copied' : 'Copy'}
											</button>
										{/if}
									</div>
								</div>
							{:else if form.saved}
								<p role="status" class={savedBox}>Saved.</p>
							{/if}
						</div>
					{/if}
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

	<section class="space-y-4" aria-labelledby="invites-heading">
		<div class="space-y-1">
			<h2 id="invites-heading" class={panelTitle}>Invite someone</h2>
			<p class={panelText}>
				Make a link and send it to them. It works for 7 days, once for each person.
			</p>
		</div>
		<form
			method="POST"
			action="?/invite"
			use:enhance={submit}
			class="flex flex-wrap items-end gap-3"
		>
			<div class="w-full sm:w-64">
				<label class={label} for="invite-role">Role they get</label>
				<SoftSelect id="invite-role" name="role">
					{#each team.roles as role (role.id)}
						<option value={role.id}>{role.name}</option>
					{/each}
				</SoftSelect>
			</div>
			<button class={solid} type="submit" disabled={busy.pending}> Create invite link </button>
		</form>
		{@render note('invite')}

		{#if form?.where === 'invite' && form.link}
			<div class="space-y-2 rounded-2xl bg-hi p-5" role="status">
				<label for="new-link" class="block text-sm font-semibold">Your invite link</label>
				<p class="text-sm">Copy it now: it is shown only this once.</p>
				<div class="flex flex-wrap gap-2">
					<input
						class="{panelInput} flex-1 font-mono text-sm"
						id="new-link"
						value={form.link}
						readonly
					/>
					{#if canCopy}
						<button class={solid} type="button" onclick={() => form?.link && copy(form.link)}>
							{copiedLink === form?.link ? 'Copied' : 'Copy'}
						</button>
					{/if}
				</div>
			</div>
		{/if}

		<div class="space-y-2 pt-4">
			<h3 class="font-sans text-sm font-semibold text-mute">Open invite links</h3>
			{#if openInvites.length === 0}
				<p class="text-sm text-mute">None open.</p>
			{:else}
				<ul role="list" class="space-y-1">
					{#each openInvites as invite (invite.id)}
						<li class={row}>
							<span
								aria-hidden="true"
								class="inline-flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-mute transition-colors duration-150 group-hover:bg-panel [&_svg]:size-5"
							>
								<Icon name="link" />
							</span>
							<span class="flex-1">
								{#if invite.email}
									<span class="block text-[1.0625rem] font-semibold break-all">{invite.email}</span>
									<span class="mt-0.5 block text-sm text-mute">
										{roleName(invite.roleId)}{#if invite.documentTitle}, with “{invite.documentTitle}”{/if}
										· expires {invite.expiresOn}
									</span>
								{:else}
									<span class="block text-[1.0625rem] font-semibold">
										{roleName(invite.roleId)}
									</span>
									<span class="mt-0.5 block text-sm text-mute">Expires {invite.expiresOn}</span>
								{/if}
							</span>
							<form method="POST" action="?/withdraw" use:enhance={submit}>
								<input type="hidden" name="invite" value={invite.id} />
								<button
									class="{rowButton} text-mute hover:bg-panel hover:text-ink"
									type="submit"
									disabled={busy.pending}
								>
									Withdraw
								</button>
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

	<section class="space-y-4" aria-labelledby="name-heading">
		<div class="space-y-1">
			<h2 id="name-heading" class={panelTitle}>Team name</h2>
			<p class={panelText}>Everyone in the team sees this name.</p>
		</div>
		<form method="POST" action="?/rename" use:enhance={submit} class="space-y-3">
			<div class="flex flex-wrap items-center gap-3">
				<label class="sr-only" for="team-name">Name</label>
				<input
					class="{softInput} sm:max-w-md"
					id="team-name"
					name="name"
					bind:value={teamName}
					autocomplete="off"
				/>
				<button class={solid} type="submit" disabled={busy.pending}> Rename team </button>
			</div>
			{@render note('rename')}
		</form>
	</section>
</div>
