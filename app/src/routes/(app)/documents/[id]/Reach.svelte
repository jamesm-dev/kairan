<script lang="ts">
	import { enhance } from '$app/forms';
	import { PERMISSION_VERBS } from '#lib/permissions.ts';
	import type { DocumentReach } from '#lib/server/access/index.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import {
		buttonSm,
		chip,
		dangerSm,
		input,
		label,
		popover,
		problemBox,
		savedBox,
		selectSm,
		solid,
		solidSm,
		summary as summaryLook
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';

	type Answer = {
		where?: string;
		problem?: string;
		saved?: boolean;
		confirm?: 'narrows' | 'opens';
		ticked?: string[];
	} | null;

	/**
	 * Who can see the document: badges in the bar above it, and a panel that drops down from them with
	 * everyone's name and, for the team owner, the forms that change it. A `<details>`, so it opens and
	 * every form posts without script.
	 */
	let { reach, form }: { reach: DocumentReach; form: Answer | undefined } = $props();
	const { submit, ...busy } = oneAtATime();

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const summary = $derived.by(() => {
		if (reach.scope === 'team') return 'Whole team';
		const parts = reach.departments.map((d) => d.name);
		if (reach.shares.length > 0) parts.push(plural(reach.shares.length, 'person', 'people'));
		return new Intl.ListFormat('en', { type: 'conjunction' }).format(parts);
	});

	// The bar shows the departments (or the whole team), then the people, up to five badges in all.
	const MOST = 5;
	const groups = $derived(
		reach.scope === 'team'
			? [{ key: 'team', name: 'Whole team', kind: 'team' as const }]
			: reach.departments.map((d) => ({ key: d.id, name: d.name, kind: 'department' as const }))
	);
	const shownPeople = $derived(reach.people.slice(0, Math.max(0, MOST - groups.length)));
	const hidden = $derived(reach.people.length - shownPeople.length);

	const manage = $derived(reach.manage);
	// After a warning the same ticks come back, so the person still sees what they chose.
	const ticked = (id: string, placed: boolean) =>
		form?.where === 'place' && form.ticked ? form.ticked.includes(id) : placed;
	// The warning was about exactly these departments: the server checks the confirmation is for them.
	const warnedFor = $derived([...(form?.ticked ?? [])].sort().join(','));
	const verbs = (permissions: (keyof typeof PERMISSION_VERBS)[]) =>
		'Can ' + permissions.map((p) => PERMISSION_VERBS[p].toLocaleLowerCase('en')).join(', ');
	const sectionTitle = 'text-sm font-semibold';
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

<details class="relative" open={!!form?.where && form.where !== 'none'}>
	<summary
		aria-label="Who can see this: {summary}"
		class="{summaryLook} flex min-h-11 items-center gap-3 rounded-lg py-1 pr-1 pl-2 transition-colors duration-150 hover:bg-soft"
	>
		<span class="flex items-center -space-x-1.5">
			{#each groups as group (group.key)}
				<Avatar name={group.name} kind={group.kind} stacked />
			{/each}
			{#each shownPeople as person (person.accountId)}
				<Avatar name={person.name} stacked />
			{/each}
			{#if hidden > 0}
				<span
					aria-hidden="true"
					class="inline-flex size-8 items-center justify-center rounded-full bg-soft text-xs font-semibold text-mute ring-2 ring-paper"
				>
					+{hidden}
				</span>
			{/if}
		</span>
		<span class="hidden text-sm text-mute lg:inline">{summary}</span>
		{#if manage}
			<span class={solidSm}>Share</span>
		{/if}
	</summary>

	<div
		class="{popover} max-h-[min(40rem,calc(100dvh-8rem))] w-[min(26rem,calc(100vw-2.5rem))] overflow-y-auto"
	>
		<div class="space-y-1 px-4 pt-4 pb-2">
			<p class="font-semibold">Who can see this</p>
			<p class="text-sm text-mute">
				{#if reach.scope === 'team'}
					Open to the whole team, each person by their team role.
				{:else}
					People in {new Intl.ListFormat('en', { type: 'conjunction' }).format(
						reach.departments.map((d) => d.name)
					)}{reach.shares.length ? ', the people it is shared with' : ''} and the team owner.
				{/if}
			</p>
		</div>

		<ul role="list" aria-label="People who can see this" class="px-2 pb-2">
			{#each reach.people as person (person.accountId)}
				<li class="flex items-center gap-3 rounded-lg px-2 py-2">
					<Avatar name={person.name} />
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium">
							{person.name}{#if person.you}&nbsp;<span class="font-normal text-mute">
									(you)
								</span>{/if}
						</span>
						<span class="block truncate text-xs text-mute">via {person.via.join(', ')}</span>
					</span>
					<span class="flex-none text-xs text-mute">{verbs(person.permissions)}</span>
				</li>
			{/each}
		</ul>

		{#if manage}
			<form
				method="POST"
				action="?/place"
				aria-label="Departments"
				use:enhance={submit}
				class="space-y-3 border-t border-line p-4"
			>
				<fieldset class="space-y-1">
					<legend class={sectionTitle}>Departments</legend>
					<p class="pb-1 text-xs text-mute">Tick none to open it to the whole team.</p>
					{#each manage.departments as department (department.id)}
						<label
							class="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-soft sm:min-h-10"
						>
							<input
								type="checkbox"
								name="department"
								value={department.id}
								checked={ticked(department.id, department.placed)}
								class="size-4 accent-current"
							/>
							<Avatar name={department.name} kind="department" size="sm" />
							<span class="flex-1 text-sm">{department.name}</span>
							<span class={chip}>{department.roleName}</span>
						</label>
					{:else}
						<p class="text-sm text-mute">The team has no departments yet.</p>
					{/each}
				</fieldset>
				{#if form?.where === 'place' && form.confirm}
					<p role="alert" class={problemBox}>{form.problem}</p>
					<input type="hidden" name="confirmedFor" value={warnedFor} />
					<label class="flex min-h-10 items-center gap-3 text-sm">
						<input type="checkbox" name="confirmed" value="yes" class="size-4 accent-current" />
						<span>I understand</span>
					</label>
				{:else}
					{@render note('place')}
				{/if}
				<div class="flex justify-end">
					<button class={buttonSm} type="submit" disabled={busy.pending}>Save departments</button>
				</div>
			</form>

			<div class="space-y-3 border-t border-line p-4">
				<p class={sectionTitle}>Shared with</p>
				{#if reach.scope === 'team'}
					<p class="text-xs text-mute">
						It is open to the whole team. Place it in a department to share it with someone outside.
					</p>
				{:else}
					{#if reach.shares.length === 0}
						<p class="text-xs text-mute">Nobody outside its departments yet.</p>
					{:else}
						<ul role="list" class="space-y-2">
							{#each reach.shares as share (share.accountId)}
								<li class="space-y-2">
									<div class="flex items-center gap-3">
										<Avatar name={share.name} />
										<span class="min-w-0 flex-1 truncate text-sm font-medium">{share.name}</span>
										<form method="POST" action="?/unshare" use:enhance={submit}>
											<input type="hidden" name="account" value={share.accountId} />
											<button class={dangerSm} type="submit" disabled={busy.pending}>
												Withdraw <span class="sr-only">share with {share.name}</span>
											</button>
										</form>
									</div>
									<form
										method="POST"
										action="?/share"
										use:enhance={submit}
										class="flex items-center gap-1.5 pl-11"
									>
										<input type="hidden" name="account" value={share.accountId} />
										<input type="hidden" name="change" value="yes" />
										<select class={selectSm} name="role" aria-label="Role for {share.name}">
											{#each manage.roles as role (role.id)}
												<option value={role.id} selected={role.id === share.roleId}>
													{role.name}
												</option>
											{/each}
										</select>
										<button class={buttonSm} type="submit" disabled={busy.pending}>
											Change role
										</button>
									</form>
									{@render note(`share:${share.accountId}`)}
								</li>
							{/each}
						</ul>
					{/if}

					{#if manage.shareable.length > 0}
						<form
							method="POST"
							action="?/share"
							aria-label="Share"
							use:enhance={submit}
							class="grid grid-cols-[1fr_auto] items-end gap-2 sm:grid-cols-[1fr_8rem_auto]"
						>
							<div class="col-span-2 sm:col-span-1">
								<label class={label} for="share-person">Person</label>
								<select class={input} id="share-person" name="account">
									{#each manage.shareable as person (person.accountId)}
										<option value={person.accountId}>{person.name}</option>
									{/each}
								</select>
							</div>
							<div>
								<label class={label} for="share-role">Role</label>
								<select class={input} id="share-role" name="role">
									{#each manage.roles as role (role.id)}
										<option value={role.id}>{role.name}</option>
									{/each}
								</select>
							</div>
							<button class={solid} type="submit" disabled={busy.pending}>Share</button>
						</form>
					{:else}
						<p class="text-xs text-mute">Everyone in the team can already see it.</p>
					{/if}
					{@render note('share')}
				{/if}
			</div>
		{/if}
	</div>
</details>
