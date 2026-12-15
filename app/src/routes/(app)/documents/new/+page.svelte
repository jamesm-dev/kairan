<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Avatar from '#lib/ui/Avatar.svelte';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import {
		buttonLg,
		card,
		ghost,
		ghostLg,
		ghostSm,
		input,
		panelText,
		problemBox,
		solid,
		solidLg
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { Permission } from '#lib/permissions.ts';
	import type { PageProps } from './$types';

	/**
	 * A new document, laid out like a document: the same bar on top with who will see it, the title as
	 * its heading (typed in place), then the Markdown. A floating bar holds Preview, Cancel and Create.
	 * Who will see it is chosen in a drawer opened by the dashed "+" (ADR-0016): the whole team or some
	 * departments, people outside those departments, and, for the team owner, people from outside the
	 * team, whose invite links are shown once the document exists.
	 */
	let { data, form }: PageProps = $props();
	const places = $derived(data.places);
	const canCreate = $derived(places.team || places.departments.length > 0);
	const { submit, ...busy } = oneAtATime();

	const refused = $derived(form && 'problem' in form ? form : null);
	const made = $derived(
		form && 'created' in form && form.created
			? { created: form.created, links: form.links ?? [] }
			: null
	);
	const viewer = $derived(places.roles.find((r) => r.name === 'Viewer'));

	// Writable $deriveds, so what was typed and chosen survives the page's script loading and a refusal.
	let title = $derived(refused?.title ?? '');
	let text = $derived(refused?.text ?? '');
	let place = $derived<'team' | 'departments'>(
		refused?.place ?? (places.team ? 'team' : 'departments')
	);
	let picked = $derived<string[]>(
		refused?.departments ?? (places.team ? [] : places.departments.slice(0, 1).map((d) => d.id))
	);
	let shares = $derived<Record<string, string>>(
		Object.fromEntries((refused?.shares ?? []).map((s) => [s.accountId, s.roleId]))
	);
	let invites = $derived<{ email: string; roleId: string }[]>(
		refused?.invites?.length ? refused.invites : [{ email: '', roleId: viewer?.id ?? '' }]
	);
	let find = $state('');
	let preview = $state(false);
	let mounted = $state(false);
	onMount(() => (mounted = true));

	const chosen = $derived(
		place === 'team' ? [] : places.departments.filter((d) => picked.includes(d.id))
	);
	const holding = (departmentIds: string[]) => chosen.find((d) => departmentIds.includes(d.id));
	/** What the creator can do on it: a role they give may allow nothing more (the owner excepted). */
	const mine = $derived(new Set(chosen.flatMap((d) => d.permissions)));
	const givable = (permissions: Permission[]) =>
		places.isOwner || permissions.every((p) => mine.has(p));
	const shareable = $derived(
		place === 'team' ? [] : places.people.filter((p) => !holding(p.departmentIds))
	);
	const found = $derived(
		shareable.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase()))
	);
	const roleOf = (accountId: string) => {
		const given = places.roles.find((r) => r.id === shares[accountId]);
		return given && givable(given.permissions) ? given : null;
	};
	const sharedWith = $derived(
		shareable.flatMap((p) => {
			const given = roleOf(p.accountId);
			return given ? [{ ...p, role: given.name }] : [];
		})
	);
	const invited = $derived(invites.filter((i) => i.email.trim() !== ''));
	const roleName = (id: string) => places.roles.find((r) => r.id === id)?.name ?? '';

	/** Everyone the bar shows, in order: the place, then people, then invitations. */
	const badges = $derived([
		...(place === 'team'
			? [{ name: 'Whole team', kind: 'team' as const, line: 'Everyone, each by their team role' }]
			: chosen.map((d) => ({
					name: d.name,
					kind: 'department' as const,
					line: 'Its members, by the department’s role'
				}))),
		...sharedWith.map((p) => ({
			name: p.name,
			kind: 'person' as const,
			line: `Shared: ${p.role}`
		})),
		...invited.map((i) => ({
			name: i.email.trim(),
			kind: 'person' as const,
			line: `Invited: ${roleName(i.roleId)}`
		}))
	]);
	const summary = $derived.by(() => {
		if (place === 'team') return 'Whole team';
		const names = chosen.map((d) => d.name);
		const others = sharedWith.length + invited.length;
		if (others > 0) names.push(`${others} ${others === 1 ? 'person' : 'people'}`);
		return names.length === 0
			? 'nobody yet'
			: names.length === 1
				? names[0]!
				: `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
	});
	const SHOWN = 3;

	function pick(id: string, on: boolean) {
		picked = on ? [...picked, id] : picked.filter((p) => p !== id);
		if (on) place = 'departments';
	}

	// Copying needs script: the button appears only once there is some.
	let copied = $state('');
	async function copy(link: string) {
		await navigator.clipboard.writeText(link);
		copied = link;
	}

	const DRAWER = 'place-drawer';
	const close =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
	const choice =
		'-mx-3 flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition-colors duration-150 hover:bg-soft';
	const heading = 'font-sans text-sm font-semibold';
</script>

<svelte:head>
	<title>New document · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#if !canCreate}
	<DocumentBar current="New document" />
	<div class="{card} space-y-3">
		<p>Your role cannot create documents.</p>
		<p class={panelText}>Ask the team owner for a role that can edit documents.</p>
		<a class={ghost} href={resolve('/(app)/documents')}>Back to documents</a>
	</div>
{:else if made}
	<DocumentBar current={made.created.title} />
	<div class="space-y-8">
		<div class="space-y-3">
			<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">{made.created.title}</h1>
			<p class="max-w-prose leading-relaxed text-mute" role="status">
				It is ready. Send each person their invite link yourself, privately: whoever holds it can
				join, once, with that email, until {made.links[0]?.expiresOn}. Copy them now, they are shown
				only this once.
			</p>
		</div>
		<ul role="list" class="space-y-3">
			{#each made.links as invite (invite.email)}
				<li class="space-y-2 rounded-2xl bg-soft p-4 sm:p-5">
					<label class="block text-sm font-semibold" for="link-{invite.email}">
						{invite.email}
					</label>
					<div class="flex flex-wrap gap-2">
						<input
							class="{input} flex-1 font-mono text-sm"
							id="link-{invite.email}"
							value={invite.link}
							readonly
						/>
						{#if mounted}
							<button class={buttonLg} type="button" onclick={() => copy(invite.link)}>
								{copied === invite.link ? 'Copied' : 'Copy'}
							</button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		<a class={solidLg} href={made.created.page}>Open the document</a>
	</div>
{:else}
	<form method="POST" action="?/create" use:enhance={submit}>
		<DocumentBar current="New document">
			<span class="group relative flex [&>*+*]:-ml-1.5">
				{#each badges.slice(0, SHOWN) as badge (badge.kind + badge.name)}
					<Avatar name={badge.name} kind={badge.kind} stacked />
				{/each}
				{#if badges.length > SHOWN}
					<span
						aria-hidden="true"
						class="relative inline-flex size-8 items-center justify-center rounded-full bg-soft text-xs font-semibold ring-2 ring-paper"
					>
						+{badges.length - SHOWN}
					</span>
				{/if}
				<!-- A card on hover. Decoration: the drawer says the same in words. -->
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-full right-0 z-40 mt-2 w-max max-w-72 translate-y-1 space-y-1.5 rounded-lg bg-ink px-3.5 py-2.5 text-left text-xs leading-relaxed text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100"
				>
					{#each badges as badge (badge.kind + badge.name)}
						<span class="block">
							<span class="block font-semibold">{badge.name}</span>
							<span class="block opacity-75">{badge.line}</span>
						</span>
					{:else}
						<span class="block">Nobody yet: pick a department.</span>
					{/each}
				</span>
			</span>
			<button
				type="button"
				popovertarget={DRAWER}
				aria-label="Who can see this: {summary}"
				class="relative inline-flex size-8 flex-none items-center justify-center rounded-full border-[1.5px] border-dashed border-mute text-mute transition-colors duration-150 before:absolute before:-inset-1.5 before:content-[''] hover:border-ink hover:text-ink [&_svg]:size-4"
			>
				<Icon name="plus" />
			</button>
		</DocumentBar>

		<label class="sr-only" for="title">Title</label>
		<input
			id="title"
			name="title"
			bind:value={title}
			required
			maxlength="200"
			autocomplete="off"
			placeholder="Untitled"
			class="-mx-2 block w-[calc(100%+1rem)] rounded-lg bg-transparent px-2 font-display text-[clamp(2rem,7vw,3rem)] leading-[1.15] font-bold tracking-[-0.02em] placeholder:text-mute/50 focus-visible:bg-soft focus-visible:outline-none"
		/>
		<p class="mt-3 py-2 text-mute">
			Write in Markdown. Type <code class="font-mono text-sm">[[</code> to link to another document.
		</p>

		<div class="mt-6">
			<EditorPane bind:value={text} links={data.links} single bind:preview />
		</div>

		{#if refused?.problem}
			<p role="alert" class="{problemBox} mt-6">{refused.problem}</p>
		{/if}

		<!-- Floats above the text while it scrolls; at the end it settles under the editor. It reaches past
		     the editor by exactly its padding, so the buttons line up with the editor's edges. -->
		<div
			class="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-10 -mx-3 mt-8 flex items-center justify-between gap-3 rounded-2xl bg-panel/90 px-3 py-3 shadow-pop ring-1 ring-line backdrop-blur-md sm:-mx-5 sm:px-5 sm:py-4"
		>
			<div>
				{#if mounted}
					<button type="button" class={buttonLg} onclick={() => (preview = !preview)}>
						{preview ? 'Write' : 'Preview'}
					</button>
				{/if}
			</div>
			<div class="flex items-center gap-1.5">
				<a class={ghostLg} href={resolve('/(app)/documents')}>Cancel</a>
				<!-- On a phone it reads "Create"; the full name stays for screen readers. One span, so the
				     button's gap does not open between the words; the space stays outside the hidden word,
				     where it is not trimmed away. -->
				<button type="submit" disabled={busy.pending} class={solidLg}>
					<span>Create <span class="max-sm:sr-only">document</span></span>
				</button>
			</div>
		</div>

		<div popover id={DRAWER} class="drawer" aria-labelledby="place-heading">
			<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
				<h2 id="place-heading" class="font-sans text-base font-semibold">Who can see this</h2>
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
			<div class="flex-1 space-y-9 overflow-y-auto px-6 pt-6 pb-10">
				<p class="text-sm leading-relaxed text-mute">
					{places.isOwner
						? 'Choose who reads it and works on it. You can change this later on the document.'
						: 'Choose who reads it and works on it. Once it is created, only the team owner can change this.'}
				</p>

				<fieldset class="space-y-1">
					<legend class="{heading} mb-2">Where it lives</legend>
					{#if places.team}
						<label class={choice}>
							<input
								type="radio"
								name="place"
								value="team"
								bind:group={place}
								class="size-4 accent-current"
							/>
							<Avatar name="Whole team" kind="team" size="sm" />
							<span class="flex-1">
								<span class="block text-sm">Whole team</span>
								<span class="block text-xs text-mute">Everyone, each by their team role</span>
							</span>
						</label>
						<label class={choice}>
							<input
								type="radio"
								name="place"
								value="departments"
								bind:group={place}
								class="size-4 accent-current"
							/>
							<span class="inline-flex size-7 items-center justify-center rounded-md bg-soft">
								<Icon name="document" />
							</span>
							<span class="flex-1">
								<span class="block text-sm">Only some departments</span>
								<span class="block text-xs text-mute">
									Their members, the people you add below, and the team owner
								</span>
							</span>
						</label>
					{:else}
						<input type="hidden" name="place" value="departments" />
					{/if}
				</fieldset>

				{#if places.departments.length > 0}
					<fieldset class="space-y-1" aria-describedby="departments-note">
						<legend class="{heading} mb-1">Departments</legend>
						<p id="departments-note" class="mb-2 text-xs text-mute">
							{places.isOwner
								? 'Pick one or more. Each department’s members get its role.'
								: 'Your departments that can edit. Pick one or more.'}
						</p>
						{#each places.departments as d (d.id)}
							<label class={choice}>
								<input
									type="checkbox"
									name="department"
									value={d.id}
									checked={place === 'departments' && picked.includes(d.id)}
									onchange={(e) => pick(d.id, e.currentTarget.checked)}
									class="size-4 accent-current"
								/>
								<Avatar name={d.name} kind="department" size="sm" />
								<span class="flex-1 text-sm">{d.name}</span>
							</label>
						{/each}
					</fieldset>
				{/if}

				{#if mounted}
					<section class="space-y-2" aria-labelledby="people-heading">
						<h3 id="people-heading" class={heading}>Also share with</h3>
						{#if place === 'team'}
							<p class="text-sm text-mute">Everyone in the team can already read it.</p>
						{:else if chosen.length === 0}
							<p class="text-sm text-mute">Pick a department first.</p>
						{:else if shareable.length === 0}
							<p class="text-sm text-mute">Everyone in your team is in those departments.</p>
						{:else}
							<p class="text-xs text-mute">
								People outside {chosen.map((d) => d.name).join(', ')}.
							</p>
							{#if shareable.length > 6}
								<label class="sr-only" for="find-person">Find a person</label>
								<input
									id="find-person"
									class="{input} mt-1"
									type="search"
									placeholder="Find a person"
									bind:value={find}
									autocomplete="off"
								/>
							{/if}
							<ul role="list" class="space-y-1">
								{#each found as person (person.accountId)}
									<li class="-mx-3 flex min-h-12 items-center gap-3 rounded-xl px-3 hover:bg-soft">
										<Avatar name={person.name} size="sm" />
										<label class="min-w-0 flex-1 truncate text-sm" for="share-{person.accountId}">
											{person.name}
										</label>
										<select
											id="share-{person.accountId}"
											name="share:{person.accountId}"
											value={roleOf(person.accountId)?.id ?? ''}
											onchange={(e) =>
												(shares = { ...shares, [person.accountId]: e.currentTarget.value })}
											class="min-h-10 rounded-lg bg-soft px-2 text-sm"
										>
											<option value="">Not shared</option>
											{#each places.roles as r (r.id)}
												<option value={r.id} disabled={!givable(r.permissions)}>{r.name}</option>
											{/each}
										</select>
									</li>
								{:else}
									<li class="text-sm text-mute">Nobody is called that.</li>
								{/each}
							</ul>
						{/if}
					</section>
				{/if}

				{#if places.isOwner && viewer}
					<section class="space-y-3" aria-labelledby="invite-heading">
						<div>
							<h3 id="invite-heading" class={heading}>Invite someone new</h3>
							<p class="mt-1 text-xs leading-relaxed text-mute">
								Once it is created, you get a link to send each person. Kairan sends no email.
							</p>
						</div>
						{#each invites as row, i (i)}
							<div class="space-y-2 rounded-xl bg-soft p-3">
								<div class="flex gap-2">
									<label class="sr-only" for="invite-email-{i}">Email</label>
									<input
										id="invite-email-{i}"
										class="{input} min-w-0 flex-1"
										type="email"
										name="invite-email"
										placeholder="name@example.com"
										autocomplete="off"
										value={row.email}
										oninput={(e) =>
											(invites = invites.map((r, j) =>
												j === i ? { ...r, email: e.currentTarget.value } : r
											))}
									/>
									<label class="sr-only" for="invite-role-{i}">Role</label>
									<select
										id="invite-role-{i}"
										name="invite-role"
										value={row.roleId}
										onchange={(e) =>
											(invites = invites.map((r, j) =>
												j === i ? { ...r, roleId: e.currentTarget.value } : r
											))}
										class="min-h-11 rounded-lg bg-panel px-2 text-sm"
									>
										{#each places.roles as r (r.id)}
											<option value={r.id}>{r.name}</option>
										{/each}
									</select>
								</div>
								{#if row.email.trim() !== ''}
									<p class="text-xs leading-relaxed text-mute">
										{place === 'team'
											? `They join your team as ${roleName(row.roleId).toLowerCase()}, so they can ${roleName(row.roleId) === 'Editor' ? 'edit' : 'read'} every document open to the whole team.`
											: `They join your team as a viewer, with this document shared as ${roleName(row.roleId).toLowerCase()}.`}
									</p>
								{/if}
							</div>
						{/each}
						{#if mounted}
							<button
								type="button"
								class={ghostSm}
								onclick={() => (invites = [...invites, { email: '', roleId: viewer.id }])}
							>
								<Icon name="plus" />Add another
							</button>
						{/if}
					</section>
				{/if}

				<button
					type="button"
					popovertarget={DRAWER}
					popovertargetaction="hide"
					class="{solid} w-full"
				>
					Done
				</button>
			</div>
		</div>
	</form>
{/if}
