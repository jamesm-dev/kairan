<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import CodesLeft from '#lib/ui/CodesLeft.svelte';
	import Day from '#lib/ui/Day.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import {
		danger,
		dangerSolid,
		dangerSolidLg,
		input,
		panelTitle,
		problemBox,
		savedBox,
		soft,
		solidLg
	} from '#lib/ui/styles.ts';
	import TileRow from '#lib/ui/TileRow.svelte';
	import { oneAtATime } from '../team/submit.svelte.ts';
	import type { PageProps } from './$types';

	/**
	 * Who is signed in, the way back in, and the way out. The same calm rows as the dashboard; changing
	 * the password, saving the team's key and deleting the account each open a sheet of their own.
	 */
	let { data, form }: PageProps = $props();
	const CODES = 10;
	const PASSWORD_SHEET = 'change-password';
	const DELETE_SHEET = 'delete-account';
	const KEY_SHEET = 'team-key';
	let passwordSheet: HTMLElement | undefined = $state();
	let keySheet: HTMLElement | undefined = $state();
	const { submit, ...busy } = oneAtATime();
	const keySave = oneAtATime();
	const keyRemove = oneAtATime();
	const leaving = oneAtATime();
	const problems = $derived(form?.where === 'password' ? (form.problems ?? {}) : {});
	const passwordSaved = $derived(form?.where === 'password' && form.saved === true);
	const keySaved = $derived(form?.where === 'key' && form.saved === true);
	const keyProblem = $derived(form?.where === 'key' ? form.problem : undefined);
	const keyRemoved = $derived(form?.where === 'removeKey' && form.removed === true);
	const removeProblem = $derived(form?.where === 'removeKey' ? form.problem : undefined);
	const deleteProblems = $derived(form?.where === 'delete' ? form.problems : {});

	// A change that is done closes its sheet; the answer is then read on the page, under the row.
	$effect(() => {
		if (passwordSaved && passwordSheet?.matches(':popover-open')) passwordSheet.hidePopover();
	});
	$effect(() => {
		if (keySaved && keySheet?.matches(':popover-open')) keySheet.hidePopover();
	});
</script>

<svelte:head>
	<title>Your account · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet error(name: 'current' | 'password' | 'confirm')}
	{#if problems[name]}
		<p id="{name}-error" class="mt-1 text-sm text-red">{problems[name]}</p>
	{/if}
{/snippet}

{#snippet changePassword()}
	<button class={soft} type="button" popovertarget={PASSWORD_SHEET}>Change password</button>
{/snippet}

{#snippet keyActions()}
	<div class="flex flex-wrap items-center gap-2">
		{#if data.key?.ready}
			<button class={soft} type="button" popovertarget={KEY_SHEET}>
				{data.key.status ? 'Replace key' : 'Add key'}
			</button>
		{/if}
		{#if data.key?.status}
			<form method="POST" action="?/removeKey" use:enhance={keyRemove.submit}>
				<button class={danger} type="submit" disabled={keyRemove.pending}>Remove key</button>
			</form>
		{/if}
	</div>
{/snippet}

{#snippet deleteAccount()}
	<button class={dangerSolid} type="button" popovertarget={DELETE_SHEET}>Delete account</button>
{/snippet}

<div class="space-y-12">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Your account</h1>
		<p class="mt-3 text-mute">Signed in as {data.account?.email}.</p>
	</div>

	<section class="space-y-3" aria-labelledby="password-heading">
		<h2 id="password-heading" class={panelTitle}>Password</h2>
		<TileRow icon="lock" title="Your password" action={changePassword}>
			Changing it signs you out of every other browser. This one stays signed in.
		</TileRow>
		{#if passwordSaved}
			<p role="status" class={savedBox}>
				Your password is changed. Every other browser is signed out; this one stays signed in.
			</p>
		{/if}
	</section>

	{#if data.key}
		<section class="space-y-3" aria-labelledby="key-heading">
			<h2 id="key-heading" class={panelTitle}>Your team’s Claude key</h2>
			{#if data.key.status}
				<TileRow icon="key" title="A key ending in {data.key.status.lastFour}" action={keyActions}>
					Saved on <Day at={data.key.status.setAt} />. Kairan will check changes for clashes with
					it; nothing uses it yet.
				</TileRow>
			{:else}
				<TileRow icon="key" title="No key saved" action={data.key.ready ? keyActions : undefined}>
					{#if data.key.ready}
						Kairan will check changes for clashes with your team’s own Claude key, paid by your
						team. Nothing uses it yet.
					{:else}
						Saving a key is not switched on for this site yet.
					{/if}
				</TileRow>
			{/if}
			{#if keySaved}
				<p role="status" class={savedBox}>Key saved.</p>
			{:else if keyRemoved}
				<p role="status" class={savedBox}>Key removed.</p>
			{:else if removeProblem}
				<p role="alert" class={problemBox}>{removeProblem}</p>
			{/if}
		</section>
	{/if}

	<section class="space-y-3" aria-labelledby="codes-heading">
		<h2 id="codes-heading" class={panelTitle}>Recovery codes</h2>
		<CodesLeft left={data.codesLeft} />
		<TileRow icon="key" title="Recovery codes left: {data.codesLeft} of {CODES}">
			Each code lets you back in once if you forget your password.
			<!-- The same number, drawn: one mark for each code, filled while it can still be used. -->
			<span aria-hidden="true" class="mt-3 flex gap-1.5">
				{#each { length: CODES }, i (i)}
					<span class="h-1.5 w-5 rounded-full {i < data.codesLeft ? 'bg-hi' : 'bg-soft'}"></span>
				{/each}
			</span>
		</TileRow>
	</section>

	<section class="space-y-3" aria-labelledby="session-heading">
		<h2 id="session-heading" class={panelTitle}>This browser</h2>
		<TileRow icon="sign-out" title="You are signed in here">
			Signing out ends your session in this browser.
			{#snippet action()}
				<form method="POST" action={resolve('/signout')}>
					<button class={soft} type="submit">Sign out</button>
				</form>
			{/snippet}
		</TileRow>
	</section>

	<section class="space-y-3" aria-labelledby="danger-heading">
		<h2 id="danger-heading" class="{panelTitle} text-red">Danger zone</h2>
		<div class="rounded-2xl bg-red/6 px-4 ring-1 ring-red/25 ring-inset sm:px-5">
			<TileRow
				icon="trash"
				title="Delete your account"
				danger
				action={data.ownerMustWait ? undefined : deleteAccount}
			>
				Signs you out everywhere and removes your sign-in. What you wrote stays with your team. This
				cannot be undone.
			</TileRow>
			{#if data.ownerMustWait}
				<p class="pb-4 text-sm leading-relaxed sm:pl-15">{data.ownerMustWait}</p>
			{/if}
		</div>
	</section>
</div>

<Sheet
	id={PASSWORD_SHEET}
	title="Change your password"
	line="Every other browser is signed out; this one stays signed in."
	reopen={form?.where === 'password' && !passwordSaved}
	bind:sheet={passwordSheet}
>
	<form
		method="POST"
		action="?/password"
		use:enhance={submit}
		novalidate
		class="flex min-h-0 flex-1 flex-col"
	>
		<fieldset
			disabled={busy.pending}
			class="min-w-0 flex-1 space-y-4 overflow-y-auto px-6 pt-4 pb-6"
		>
			{#if problems.form}
				<p role="alert" class={problemBox}>{problems.form}</p>
			{/if}
			<div>
				<label for="current">Current password</label>
				<input
					class={input}
					id="current"
					name="current"
					type="password"
					autocomplete="current-password"
					aria-invalid={problems.current ? 'true' : undefined}
					aria-describedby={problems.current ? 'current-error' : undefined}
				/>
				{@render error('current')}
			</div>
			<div>
				<label for="password">New password</label>
				<input
					class={input}
					id="password"
					name="password"
					type="password"
					autocomplete="new-password"
					aria-invalid={problems.password ? 'true' : undefined}
					aria-describedby={problems.password ? 'password-error' : 'password-hint'}
				/>
				{#if problems.password}
					{@render error('password')}
				{:else}
					<p id="password-hint" class="mt-1 text-sm text-mute">At least 12 characters.</p>
				{/if}
			</div>
			<div>
				<label for="confirm">Retype new password</label>
				<input
					class={input}
					id="confirm"
					name="confirm"
					type="password"
					autocomplete="new-password"
					aria-invalid={problems.confirm ? 'true' : undefined}
					aria-describedby={problems.confirm ? 'confirm-error' : undefined}
				/>
				{@render error('confirm')}
			</div>
		</fieldset>
		<div class="flex-none border-t border-line px-6 py-4">
			<button class="{solidLg} w-full" type="submit" disabled={busy.pending}>
				Change password
			</button>
		</div>
	</form>
</Sheet>

{#if data.key?.ready}
	<Sheet
		id={KEY_SHEET}
		title={data.key.status ? 'Replace your team’s Claude key' : 'Add your team’s Claude key'}
		line="It is stored locked, and shown only by its last four characters."
		reopen={keyProblem !== undefined}
		bind:sheet={keySheet}
	>
		<form
			method="POST"
			action="?/key"
			use:enhance={keySave.submit}
			novalidate
			class="flex min-h-0 flex-1 flex-col"
		>
			<fieldset
				disabled={keySave.pending}
				class="min-w-0 flex-1 space-y-4 overflow-y-auto px-6 pt-4 pb-6"
			>
				{#if keyProblem}
					<p role="alert" class={problemBox}>{keyProblem}</p>
				{/if}
				<div>
					<label for="key">Claude API key</label>
					<input
						class={input}
						id="key"
						name="key"
						type="password"
						autocomplete="off"
						spellcheck="false"
						aria-invalid={keyProblem ? 'true' : undefined}
						aria-describedby="key-hint"
					/>
					<p id="key-hint" class="mt-1 text-sm text-mute">
						It starts with sk-ant-. Make one at console.anthropic.com.
					</p>
				</div>
			</fieldset>
			<div class="flex-none border-t border-line px-6 py-4">
				<button class="{solidLg} w-full" type="submit" disabled={keySave.pending}>Save key</button>
			</div>
		</form>
	</Sheet>
{/if}

{#if !data.ownerMustWait}
	<Sheet
		id={DELETE_SHEET}
		title="Delete your account"
		line="This cannot be undone."
		reopen={form?.where === 'delete'}
	>
		<form
			method="POST"
			action="?/delete"
			use:enhance={leaving.submit}
			novalidate
			class="flex min-h-0 flex-1 flex-col"
		>
			<fieldset
				disabled={leaving.pending}
				class="min-w-0 flex-1 space-y-4 overflow-y-auto px-6 pt-4 pb-6"
			>
				<ul class="list-disc space-y-1 pl-5 text-sm leading-relaxed text-mute">
					<li>You are signed out of every browser, this one too.</li>
					<li>
						Your sign-in, recovery codes and private drafts are removed, and you leave your team.
					</li>
					<li>
						What you wrote stays in your team’s documents and history, shown as a former member.
					</li>
				</ul>
				{#if deleteProblems.form}
					<p role="alert" class={problemBox}>{deleteProblems.form}</p>
				{/if}
				<div>
					<label for="delete-password">Your password, to confirm</label>
					<input
						class={input}
						id="delete-password"
						name="password"
						type="password"
						autocomplete="current-password"
						aria-invalid={deleteProblems.current ? 'true' : undefined}
						aria-describedby={deleteProblems.current ? 'delete-password-error' : undefined}
					/>
					{#if deleteProblems.current}
						<p id="delete-password-error" class="mt-1 text-sm text-red">
							{deleteProblems.current}
						</p>
					{/if}
				</div>
			</fieldset>
			<div class="flex-none border-t border-line px-6 py-4">
				<button class="{dangerSolidLg} w-full" type="submit" disabled={leaving.pending}>
					Delete my account
				</button>
			</div>
		</form>
	</Sheet>
{/if}
