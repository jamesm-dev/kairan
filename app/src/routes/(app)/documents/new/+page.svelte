<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { deserialize, enhance, type SubmitFunction } from '$app/forms';
	import { beforeNavigate, goto, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { previewReach } from '#lib/access/reach.ts';
	import Avatar from '#lib/ui/Avatar.svelte';
	import DocumentBar from '#lib/ui/DocumentBar.svelte';
	import EditorPane from '#lib/ui/EditorPane.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import ReachBadges from '#lib/ui/ReachBadges.svelte';
	import { reachBadges } from '#lib/ui/reach-badges.ts';
	import ReachPeople from '#lib/ui/ReachPeople.svelte';
	import {
		buttonLg,
		buttonSm,
		card,
		chip,
		dangerSm,
		ghost,
		ghostLg,
		ghostSm,
		input,
		label,
		panelText,
		problemBox,
		selectSm,
		solid,
		solidLg,
		solidSm
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { Permission } from '#lib/permissions.ts';
	import type { PageProps } from './$types';

	/**
	 * A new document, laid out like a document: the same bar on top with who will see it, the title as
	 * its heading (typed in place), then the Markdown. A floating bar holds Preview, Cancel and Create.
	 * Who will see it is chosen as on a document's own page (ADR-0016): the dashed "+" opens the drawer,
	 * with its departments (none ticked: the whole team) and everyone who will see it, worked out as the
	 * document's page will list them; Share opens the sheet, for people outside those departments and,
	 * for the team owner, people from outside the team, whose invite links are shown once the document
	 * exists. What is typed saves itself as a
	 * private draft a moment after each change and when the page is left (ADR-0017), so a person can
	 * close it and continue later from "Your drafts".
	 */
	let { data, form }: PageProps = $props();
	const places = $derived(data.places);
	const canCreate = $derived(places.team || places.departments.length > 0);
	const { submit: once, ...busy } = oneAtATime();

	const refused = $derived(form && 'problem' in form ? form : null);
	const made = $derived(
		form && 'created' in form && form.created
			? { created: form.created, links: form.links ?? [] }
			: null
	);
	const viewer = $derived(places.roles.find((r) => r.name === 'Viewer'));

	// The draft the page opened with, read once: the page's data is read again when the look changes
	// (LookSwitch), and that must not put back older words over what is being typed.
	const opened = untrack(() => data.draft);
	// Writable $deriveds, so what was typed and chosen survives the page's script loading and a refusal.
	let title = $derived(refused?.title ?? opened?.title ?? '');
	let text = $derived(refused?.text ?? opened?.text ?? '');
	// The draft this page saves into: made by the first save, then kept in the address (?draft=…).
	let draftId = $derived<string | null>(refused?.draft || opened?.id || null);
	let picked = $derived<string[]>(
		refused?.departments ?? (places.team ? [] : places.departments.slice(0, 1).map((d) => d.id))
	);
	let shares = $derived<{ accountId: string; roleId: string }[]>(refused?.shares ?? []);
	let invites = $derived<{ email: string; roleId: string }[]>(
		refused?.invites?.length ? refused.invites : [{ email: '', roleId: viewer?.id ?? '' }]
	);
	let preview = $state(false);
	let mounted = $state(false);

	// Saving as one writes (ADR-0017). Only real changes are sent, one save at a time; a change made
	// while one is on its way is sent after it.
	const PAUSE = 800;
	let saveState = $state<'idle' | 'waiting' | 'saving' | 'saved' | 'failed'>('idle');
	let saveProblem = $state('');
	// What the server holds: the draft as opened, then each save's words.
	let stored = { title: opened?.title ?? '', text: opened?.text ?? '' };
	let timer: ReturnType<typeof setTimeout> | undefined;
	let inFlight: Promise<void> | null = null;
	// Once Create is pressed nothing more is saved: the draft goes with the new document.
	let creating = false;
	const dirty = () => title !== stored.title || text !== stored.text;

	// The address names the draft, so a reload or a bookmark continues it.
	function keep(id: string | null) {
		draftId = id;
		const now = new URLSearchParams(location.search).get('draft');
		if (now === id) return;
		// resolve() plus the draft's id.
		/* eslint-disable svelte/no-navigation-without-resolve */
		void replaceState(
			id ? `${resolve('/(app)/documents/new')}?draft=${id}` : resolve('/(app)/documents/new'),
			page.state
		);
		/* eslint-enable svelte/no-navigation-without-resolve */
	}

	async function save(leaving = false): Promise<void> {
		clearTimeout(timer);
		if (creating || made || !dirty()) return;
		if (inFlight) {
			// Leaving does not wait here: the latest words follow the save on its way.
			const waited = inFlight;
			if (leaving) return waited.then(() => save(true));
			await waited;
			return save();
		}
		const sent = { title, text };
		const body = new FormData();
		body.set('title', sent.title);
		body.set('text', sent.text);
		if (draftId) body.set('draft', draftId);
		saveState = 'saving';
		inFlight = (async () => {
			try {
				const response = await fetch('?/save', {
					method: 'POST',
					body,
					headers: { 'x-sveltekit-action': 'true' },
					// Lets the save finish after the page is gone; browsers allow it for small bodies only.
					keepalive: leaving && sent.title.length + sent.text.length < 60_000
				});
				const result = deserialize(await response.text());
				if (result.type === 'success' && result.data?.saved) {
					const saved = result.data.saved as { id: string | null };
					stored = sent;
					keep(saved.id);
					saveState = saved.id ? 'saved' : 'idle';
					saveProblem = '';
				} else {
					saveState = 'failed';
					saveProblem =
						result.type === 'failure' && typeof result.data?.saveProblem === 'string'
							? result.data.saveProblem
							: 'Your changes are not saved yet. Check your connection.';
				}
			} catch {
				saveState = 'failed';
				saveProblem = 'Your changes are not saved yet. Check your connection.';
			}
		})();
		await inFlight;
		inFlight = null;
		if (!leaving && dirty()) schedule();
	}

	function schedule() {
		clearTimeout(timer);
		saveState = 'waiting';
		timer = setTimeout(() => void save(), PAUSE);
	}

	// Any change to the title or the text, once the page's script runs.
	$effect(() => {
		void title;
		void text;
		if (mounted && !creating && !made && dirty()) schedule();
	});

	onMount(() => {
		mounted = true;
		const flush = () => void save(true);
		const hidden = () => {
			if (document.visibilityState === 'hidden') flush();
		};
		addEventListener('pagehide', flush);
		document.addEventListener('visibilitychange', hidden);
		return () => {
			removeEventListener('pagehide', flush);
			document.removeEventListener('visibilitychange', hidden);
			clearTimeout(timer);
		};
	});
	// Leaving for another page of the app with words not yet saved: the move waits for the save, then
	// loads the next page afresh (a link starts loading it on hover, before the save), so the documents
	// list already shows the draft. A save that fails does not keep the person here. Leaving the site is
	// the pagehide flush above.
	let going = false;
	beforeNavigate((nav) => {
		if (nav.willUnload || !nav.to || going || creating || made || !dirty()) return;
		nav.cancel();
		going = true;
		const to = nav.to.url;
		const delta = nav.type === 'popstate' ? nav.delta : undefined;
		void save().finally(() => {
			if (delta !== undefined) history.go(delta);
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- where the person was already going
			else void goto(to, { invalidateAll: true });
		});
	});

	// Create waits for a save on its way, then stops saving: the draft is removed with the creation.
	const submit: SubmitFunction = async (input) => {
		clearTimeout(timer);
		if (inFlight) await inFlight;
		// The form was read when Create was pressed: a first save that landed since made the draft.
		if (draftId) input.formData.set('draft', draftId);
		creating = true;
		const after = await once(input);
		return async (done) => {
			await after?.(done);
			// Refused: saving carries on, starting with anything typed since the last save.
			if (done.result.type === 'failure' || done.result.type === 'error') {
				creating = false;
				if (dirty()) schedule();
			}
		};
	};
	const saveStatus = $derived(
		saveState === 'waiting' || saveState === 'saving'
			? 'Saving…'
			: saveState === 'saved'
				? 'Saved'
				: saveState === 'failed'
					? 'Not saved'
					: ''
	);

	const chosen = $derived(places.departments.filter((d) => picked.includes(d.id)));
	// No department ticked: open to the whole team, when the creator's team role allows that.
	const open = $derived(chosen.length === 0);
	const nobody = $derived(open && !places.team);
	const holding = (departmentIds: string[]) => chosen.find((d) => departmentIds.includes(d.id));
	/** What the creator can do on it: a role they give may allow nothing more (the owner excepted). */
	const mine = $derived(new Set(chosen.flatMap((d) => d.permissions)));
	const givable = (permissions: Permission[]) =>
		places.isOwner || permissions.every((p) => mine.has(p));
	// A share is for someone outside its departments; open to the whole team, there is nobody to add.
	const shareable = $derived(
		open ? [] : places.people.filter((p) => !p.you && !holding(p.departmentIds))
	);
	/** The shares that apply to what is ticked now, in the order they were given. */
	const given = $derived(
		shares.flatMap((s) => {
			const person = shareable.find((p) => p.accountId === s.accountId);
			const role = places.roles.find((r) => r.id === s.roleId);
			return person && role && givable(role.permissions) ? [{ person, role }] : [];
		})
	);
	const unshared = $derived(
		shareable.filter((p) => !given.some((g) => g.person.accountId === p.accountId))
	);
	const invited = $derived(invites.filter((i) => i.email.trim() !== ''));
	const roleName = (id: string) => places.roles.find((r) => r.id === id)?.name ?? '';

	/** Everyone who will see it once it exists: the list its page will show, worked out the same way. */
	const people = $derived(
		nobody
			? []
			: previewReach({
					departments: chosen.map((d) => ({
						id: d.id,
						name: d.name,
						role: { name: d.roleName, permissions: d.permissions }
					})),
					members: places.people,
					shares: given.map((g) => ({
						accountId: g.person.accountId,
						role: { name: g.role.name, permissions: g.role.permissions }
					}))
				})
	);
	/** The bar: as on the document, then the people invited, who see it once they join. */
	const everyone = $derived(
		reachBadges(
			nobody ? [] : open ? 'team' : chosen,
			people,
			invited.map((i, n) => ({
				key: `invite:${n}`,
				name: i.email.trim(),
				kind: 'person' as const,
				lines: [`Invited: ${roleName(i.roleId)}`]
			}))
		)
	);
	const list = (parts: string[]) =>
		new Intl.ListFormat('en', { type: 'conjunction' }).format(parts);
	const summary = $derived.by(() => {
		if (nobody) return 'nobody yet';
		if (open) return 'Whole team';
		const names = chosen.map((d) => d.name);
		const others = given.length + invited.length;
		if (others > 0) names.push(`${others} ${others === 1 ? 'person' : 'people'}`);
		return list(names);
	});

	function pick(id: string, on: boolean) {
		picked = on ? [...picked, id] : picked.filter((p) => p !== id);
	}

	// The Share sheet's form: whom to add, and with which role (Viewer unless changed).
	let adding = $state('');
	let addingRole = $state('');
	const toShare = $derived(
		unshared.some((p) => p.accountId === adding) ? adding : (unshared[0]?.accountId ?? '')
	);
	const roleToGive = $derived(
		places.roles.some((r) => r.id === addingRole && givable(r.permissions))
			? addingRole
			: (viewer?.id ?? '')
	);
	function give() {
		if (!toShare || !roleToGive) return;
		shares = [
			...shares.filter((s) => s.accountId !== toShare),
			{ accountId: toShare, roleId: roleToGive }
		];
	}
	const withdraw = (accountId: string) => {
		shares = shares.filter((s) => s.accountId !== accountId);
	};
	const change = (accountId: string, roleId: string) => {
		shares = shares.map((s) => (s.accountId === accountId ? { ...s, roleId } : s));
	};

	// Copying needs script: the button appears only once there is some.
	let copied = $state('');
	async function copy(link: string) {
		await navigator.clipboard.writeText(link);
		copied = link;
	}

	const DRAWER = 'place-drawer';
	const SHEET = 'share-sheet';
	const close =
		'relative inline-flex size-9 items-center justify-center rounded-lg text-mute transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] hover:bg-soft hover:text-ink [&_svg]:size-5';
	const heading = 'font-sans text-base font-semibold';
	const sectionTitle = 'font-sans text-sm font-semibold text-mute';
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
			<div class="flex items-center gap-2.5">
				<ReachBadges {everyone} />
				<button
					type="button"
					popovertarget={DRAWER}
					aria-label="Who can see this: {summary}"
					class="relative inline-flex size-8 flex-none items-center justify-center rounded-full border-[1.5px] border-dashed border-mute text-mute transition-colors duration-150 before:absolute before:-inset-1.5 before:content-[''] hover:border-ink hover:text-ink [&_svg]:size-4"
				>
					<Icon name="plus" />
				</button>
				<button type="button" popovertarget={SHEET} class="{solidSm} ml-1">Share</button>
			</div>
		</DocumentBar>

		{#if draftId}
			<input type="hidden" name="draft" value={draftId} />
		{/if}
		{#each given as g (g.person.accountId)}
			<input type="hidden" name="share:{g.person.accountId}" value={g.role.id} />
		{/each}
		{#if data.missing}
			<p role="status" class="mb-6 rounded-xl bg-soft px-4 py-3 text-sm leading-relaxed">
				That draft is gone: it was created or discarded. This is a new, empty page.
			</p>
		{/if}
		{#if opened?.notes.length && !refused}
			<div
				role="note"
				class="mb-6 space-y-1.5 rounded-xl bg-soft px-4 py-3 text-sm leading-relaxed"
			>
				<p class="font-semibold">Imported. Check it before you create it:</p>
				<ul class="list-disc space-y-1 pl-5 text-mute">
					{#each opened.notes as note, i (i)}
						<li>{note}</li>
					{/each}
				</ul>
			</div>
		{/if}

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
		{#if saveState === 'failed' && saveProblem}
			<p role="alert" class="{problemBox} mt-6">{saveProblem}</p>
		{/if}

		<!-- Floats above the text while it scrolls; at the end it settles under the editor. It reaches past
		     the editor by exactly its padding, so the buttons line up with the editor's edges. -->
		<div
			class="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-10 -mx-3 mt-8 flex items-center justify-between gap-3 rounded-2xl bg-panel/90 px-3 py-3 shadow-pop ring-1 ring-line backdrop-blur-md sm:-mx-5 sm:px-5 sm:py-4"
		>
			<div class="flex min-w-0 items-center gap-3">
				{#if mounted}
					<button type="button" class={buttonLg} onclick={() => (preview = !preview)}>
						{preview ? 'Write' : 'Preview'}
					</button>
				{/if}
				<!-- Said once a save is under way or done, never while the page loads. -->
				<span role="status" class="truncate text-sm text-mute">
					{#if mounted}{saveStatus}{/if}
				</span>
			</div>
			<div class="flex items-center gap-1.5">
				<!-- Leaving keeps the draft: it waits under "Your drafts" on the documents page. -->
				<a class={ghostLg} href={resolve('/(app)/documents')}>Close</a>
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
				<h2 id="place-heading" class={heading}>Who can see this</h2>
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
					{#if nobody}
						Pick at least one department.
					{:else if open}
						Open to the whole team, each person by their team role.
					{:else}
						People in {list(chosen.map((d) => d.name))}{given.length
							? ', the people it is shared with'
							: ''} and the team owner.
					{/if}
					{places.isOwner
						? 'You can change this later on the document.'
						: 'Once it is created, only the team owner can change this.'}
				</p>

				{#if places.departments.length > 0}
					<div class="px-6 pt-7">
						<fieldset class="space-y-1.5" aria-describedby="departments-note">
							<legend class={sectionTitle}>Departments</legend>
							<p id="departments-note" class="pb-2 text-xs text-mute">
								{places.team
									? 'Tick none to open it to the whole team.'
									: 'Your departments that can edit. Pick one or more.'}
							</p>
							{#each places.departments as d (d.id)}
								<label
									class="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-soft"
								>
									<input
										type="checkbox"
										name="department"
										value={d.id}
										checked={picked.includes(d.id)}
										onchange={(e) => pick(d.id, e.currentTarget.checked)}
										class="size-4 accent-current"
									/>
									<Avatar name={d.name} kind="department" size="sm" />
									<span class="flex-1 text-sm">{d.name}</span>
									<span class={chip}>{d.roleName}</span>
								</label>
							{/each}
						</fieldset>
					</div>
				{/if}

				<ReachPeople {people} empty="Nobody yet: pick a department." />

				<div class="px-6 pt-8">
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
		</div>

		<div popover id={SHEET} class="sheet" aria-labelledby="share-heading">
			<div
				aria-hidden="true"
				class="mx-auto mt-2 h-1 w-10 flex-none rounded-full bg-edge sm:hidden"
			></div>
			<div class="flex flex-none items-center justify-between gap-4 border-b border-line px-6 py-4">
				<h2 id="share-heading" class="{heading} min-w-0 truncate">
					Share “{title.trim() || 'Untitled'}”
				</h2>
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
				{#if open}
					<div class="space-y-4">
						<p class="text-sm text-mute">
							{nobody
								? 'Pick a department first, then share it with people outside it.'
								: 'It is open to the whole team. Place it in a department first to share it with one person outside it.'}
						</p>
						<button type="button" popovertarget={DRAWER} class={buttonSm}>
							Choose departments
						</button>
					</div>
				{:else if !mounted}
					<p class="text-sm text-mute">
						Sharing with one person needs JavaScript. Turn it on, or create the document first.
					</p>
				{:else}
					{#if unshared.length > 0}
						<div
							role="group"
							aria-label="Share"
							class="grid grid-cols-[1fr_auto] items-end gap-3 sm:grid-cols-[1fr_9rem_auto]"
						>
							<div class="col-span-2 sm:col-span-1">
								<label class={label} for="share-person">Person</label>
								<select
									class={input}
									id="share-person"
									value={toShare}
									onchange={(e) => (adding = e.currentTarget.value)}
								>
									{#each unshared as person (person.accountId)}
										<option value={person.accountId}>{person.name}</option>
									{/each}
								</select>
							</div>
							<div>
								<label class={label} for="share-role">Role</label>
								<select
									class={input}
									id="share-role"
									value={roleToGive}
									onchange={(e) => (addingRole = e.currentTarget.value)}
								>
									{#each places.roles as r (r.id)}
										<option value={r.id} disabled={!givable(r.permissions)}>{r.name}</option>
									{/each}
								</select>
							</div>
							<button class={solid} type="button" onclick={give}>Give access</button>
						</div>
					{:else if shareable.length === 0}
						<p class="text-sm text-mute">
							Everyone in your team is in {list(chosen.map((d) => d.name))}.
						</p>
					{:else}
						<p class="text-sm text-mute">Everyone outside its departments has it now.</p>
					{/if}

					<div class="space-y-4">
						<h3 class={sectionTitle}>Shared with</h3>
						{#if given.length === 0}
							<p class="text-sm text-mute">Nobody outside its departments yet.</p>
						{:else}
							<ul role="list" class="space-y-5">
								{#each given as g (g.person.accountId)}
									<li class="space-y-2.5">
										<div class="flex items-center gap-3.5">
											<Avatar name={g.person.name} />
											<span class="min-w-0 flex-1 truncate text-sm font-medium">
												{g.person.name}
											</span>
											<button
												class={dangerSm}
												type="button"
												onclick={() => withdraw(g.person.accountId)}
											>
												Withdraw <span class="sr-only">share with {g.person.name}</span>
											</button>
										</div>
										<div class="pl-11">
											<select
												class={selectSm}
												aria-label="Role for {g.person.name}"
												value={g.role.id}
												onchange={(e) => change(g.person.accountId, e.currentTarget.value)}
											>
												{#each places.roles as r (r.id)}
													<option value={r.id} disabled={!givable(r.permissions)}>{r.name}</option>
												{/each}
											</select>
										</div>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/if}

				{#if places.isOwner && viewer}
					<section class="space-y-3" aria-labelledby="invite-heading">
						<div>
							<h3 id="invite-heading" class={sectionTitle}>Invite someone new</h3>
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
									<label class="sr-only" for="invite-role-{i}">Invite as</label>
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
										{open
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
					popovertarget={SHEET}
					popovertargetaction="hide"
					class="{solid} w-full"
				>
					Done
				</button>
			</div>
		</div>
	</form>
{/if}
