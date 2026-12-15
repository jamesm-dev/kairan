<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { PERMISSION_VERBS } from '#lib/permissions.ts';
	import type { DocumentReach } from '#lib/server/access/index.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import {
		buttonSm,
		chip,
		dangerSm,
		input,
		label,
		problemBox,
		savedBox,
		selectSm,
		solid,
		solidSm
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
	 * Who can see the document, in the bar above it: a badge for each department (or the whole team) and
	 * each person, with a card on hover; a "+" that opens the full list in a drawer, where the team owner
	 * also picks its departments; and for the owner a Share button, which opens a sheet. Drawer and sheet
	 * are popovers, so they open, close and every form posts without script.
	 */
	let { reach, form, title }: { reach: DocumentReach; form: Answer | undefined; title: string } =
		$props();
	const { submit, ...busy } = oneAtATime();

	const DRAWER = 'reach-drawer';
	const SHEET = 'share-sheet';
	let drawer: HTMLElement | undefined = $state();
	let sheet: HTMLElement | undefined = $state();

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const list = (parts: string[]) =>
		new Intl.ListFormat('en', { type: 'conjunction' }).format(parts);
	const summary = $derived.by(() => {
		if (reach.scope === 'team') return 'Whole team';
		const parts = reach.departments.map((d) => d.name);
		if (reach.shares.length > 0) parts.push(plural(reach.shares.length, 'person', 'people'));
		return list(parts);
	});
	const verbs = (permissions: (keyof typeof PERMISSION_VERBS)[]) =>
		'Can ' + permissions.map((p) => PERMISSION_VERBS[p].toLocaleLowerCase('en')).join(', ');

	// The bar shows the departments (or the whole team), then the people: seven badges at most (three on
	// a phone, where the bar is narrow), then one more circle counting the rest.
	const MOST = 7;
	const MOST_ON_PHONE = 3;
	type Badge = {
		key: string;
		name: string;
		kind: 'person' | 'department' | 'team';
		lines: string[];
	};
	const groups: Badge[] = $derived(
		reach.scope === 'team'
			? [
					{
						key: 'team',
						name: 'Whole team',
						kind: 'team',
						lines: ['Each person by their team role']
					}
				]
			: reach.departments.map((d) => ({
					key: d.id,
					name: d.name,
					kind: 'department',
					lines: [`Department · ${d.roleName}`]
				}))
	);
	const everyone: Badge[] = $derived([
		...groups,
		...reach.people.map((p): Badge => ({
			key: p.accountId,
			name: p.you ? `${p.name} (you)` : p.name,
			kind: 'person',
			lines: [p.via.join(', ')]
		}))
	]);
	const shown = $derived(everyone.slice(0, MOST));
	// The rest, by name, on the count's card: a few names, then how many more.
	const restOf = (rest: Badge[], key: string): Badge => ({
		key,
		name: `${rest.length} more`,
		kind: 'person',
		lines: [
			...rest.slice(0, 5).map((b) => b.name),
			...(rest.length > 5 ? [`and ${rest.length - 5} more`] : [])
		]
	});
	const rest = $derived(everyone.slice(MOST));
	const restOnPhone = $derived(everyone.slice(MOST_ON_PHONE));

	const manage = $derived(reach.manage);
	// After a warning the same ticks come back, so the person still sees what they chose.
	const ticked = (id: string, placed: boolean) =>
		form?.where === 'place' && form.ticked ? form.ticked.includes(id) : placed;
	// The warning was about exactly these departments: the server checks the confirmation is for them.
	const warnedFor = $derived([...(form?.ticked ?? [])].sort().join(','));

	// A form's answer is shown in its panel. With script the panel is open already, or opened here; the
	// chip in the bar is for a page sent back by the server before any script runs.
	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	const answerPanel = $derived(
		form?.where === 'place' ? DRAWER : form?.where?.startsWith('share') ? SHEET : null
	);
	$effect(() => {
		const panel = answerPanel === DRAWER ? drawer : answerPanel === SHEET ? sheet : undefined;
		if (panel && !panel.matches(':popover-open')) panel.showPopover();
	});

	const close =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
	const heading = 'font-sans text-base font-semibold';
	const sectionTitle = 'px-6 pt-7 pb-3 font-sans text-sm font-semibold text-mute';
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

{#snippet badge(item: Badge, count?: number, only = '')}
	<span class="group relative {only}">
		{#if count}
			<span
				class="inline-flex size-8 items-center justify-center rounded-full bg-soft text-xs font-semibold text-mute ring-2 ring-paper"
			>
				+{count}
			</span>
		{:else}
			<Avatar name={item.name} kind={item.kind} stacked />
		{/if}
		<!-- A card on hover. Decoration: the drawer says the same in words. -->
		<span
			aria-hidden="true"
			class="pointer-events-none absolute top-full right-0 z-40 mt-2 w-max max-w-64 translate-y-1 rounded-lg bg-ink px-3.5 py-2.5 text-left text-xs leading-relaxed text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100"
		>
			<span class="block font-semibold">{item.name}</span>
			{#each item.lines as line, i (i)}<span class="block opacity-75">{line}</span>{/each}
		</span>
	</span>
{/snippet}

<div class="flex items-center gap-2.5">
	<span class="flex items-center [&>*+*]:-ml-1.5">
		{#each shown as item, i (item.key)}{@render badge(
				item,
				0,
				i < MOST_ON_PHONE ? '' : 'max-sm:hidden'
			)}{/each}
		{#if restOnPhone.length > 0}
			{@render badge(restOf(restOnPhone, 'rest-phone'), restOnPhone.length, 'sm:hidden')}
		{/if}
		{#if rest.length > 0}
			{@render badge(restOf(rest, 'rest'), rest.length, 'max-sm:hidden')}
		{/if}
	</span>
	<button
		type="button"
		popovertarget={DRAWER}
		aria-label="Who can see this: {summary}"
		class="relative inline-flex size-8 flex-none items-center justify-center rounded-full border-[1.5px] border-dashed border-mute text-mute transition-colors duration-150 before:absolute before:-inset-1.5 before:content-[''] hover:border-ink hover:text-ink [&_svg]:size-4"
	>
		<Icon name="plus" />
	</button>
	{#if form?.where && !hydrated}
		<button type="button" popovertarget={answerPanel ?? DRAWER} class={chip}>
			{form.problem ? 'See message' : 'Saved'}
		</button>
	{/if}
	{#if manage}
		<button type="button" popovertarget={SHEET} class="{solidSm} ml-1">Share</button>
	{/if}
</div>

<div popover id={DRAWER} bind:this={drawer} class="drawer" aria-labelledby="reach-heading">
	<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
		<h2 id="reach-heading" class={heading}>Who can see this</h2>
		<button
			type="button"
			popovertarget={DRAWER}
			popovertargetaction="hide"
			aria-label="Close"
			class={close}
		>
			<Icon name="close" />
		</button>
	</div>

	<div class="flex-1 overflow-y-auto pb-8">
		<p class="px-6 pt-5 text-sm leading-relaxed text-mute">
			{#if reach.scope === 'team'}
				Open to the whole team, each person by their team role.
			{:else}
				People in {list(reach.departments.map((d) => d.name))}{reach.shares.length
					? ', the people it is shared with'
					: ''} and the team owner.
			{/if}
		</p>

		{#if manage}
			<form
				method="POST"
				action="?/place"
				aria-label="Departments"
				use:enhance={submit}
				class="space-y-4 px-6 pt-7"
			>
				<fieldset class="space-y-1.5">
					<legend class="font-sans text-sm font-semibold text-mute">Departments</legend>
					<p class="pb-2 text-xs text-mute">Tick none to open it to the whole team.</p>
					{#each manage.departments as department (department.id)}
						<label
							class="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-soft"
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
					<label class="flex min-h-11 items-center gap-3 text-sm">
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
		{:else if reach.scope === 'departments'}
			<h3 class={sectionTitle}>Departments</h3>
			<ul role="list" class="space-y-1 px-4">
				{#each reach.departments as department (department.id)}
					<li class="flex min-h-11 items-center gap-3 px-2">
						<Avatar name={department.name} kind="department" size="sm" />
						<span class="flex-1 text-sm">{department.name}</span>
						<span class={chip}>{department.roleName}</span>
					</li>
				{/each}
			</ul>
		{/if}

		<h3 class={sectionTitle}>People · {reach.people.length}</h3>
		<ul role="list" aria-label="People who can see this" class="space-y-1 px-4">
			{#each reach.people as person (person.accountId)}
				<li class="flex items-center gap-3.5 rounded-lg px-2 py-2.5">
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
	</div>
</div>

{#if manage}
	<div popover id={SHEET} bind:this={sheet} class="sheet" aria-labelledby="share-heading">
		<div
			aria-hidden="true"
			class="mx-auto mt-2 h-1 w-10 flex-none rounded-full bg-edge sm:hidden"
		></div>
		<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
			<h2 id="share-heading" class="{heading} min-w-0 truncate">Share “{title}”</h2>
			<button
				type="button"
				popovertarget={SHEET}
				popovertargetaction="hide"
				aria-label="Close"
				class={close}
			>
				<Icon name="close" />
			</button>
		</div>

		<div class="flex-1 space-y-7 overflow-y-auto px-6 pt-6 pb-8">
			{#if reach.scope === 'team'}
				<p class="text-sm text-mute">
					It is open to the whole team. Place it in a department first to share it with one person
					outside it.
				</p>
				<button type="button" popovertarget={DRAWER} class={buttonSm}>Choose departments</button>
			{:else}
				{#if manage.shareable.length > 0}
					<form
						method="POST"
						action="?/share"
						aria-label="Share"
						use:enhance={submit}
						class="grid grid-cols-[1fr_auto] items-end gap-3 sm:grid-cols-[1fr_9rem_auto]"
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
						<button class={solid} type="submit" disabled={busy.pending}>Give access</button>
					</form>
				{:else}
					<p class="text-sm text-mute">Everyone in the team can already see it.</p>
				{/if}
				{@render note('share')}

				<div class="space-y-4">
					<h3 class="font-sans text-sm font-semibold text-mute">Shared with</h3>
					{#if reach.shares.length === 0}
						<p class="text-sm text-mute">Nobody outside its departments yet.</p>
					{:else}
						<ul role="list" class="space-y-5">
							{#each reach.shares as share (share.accountId)}
								<li class="space-y-2.5">
									<div class="flex items-center gap-3.5">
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
				</div>
			{/if}
		</div>
	</div>
{/if}
