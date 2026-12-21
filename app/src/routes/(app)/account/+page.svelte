<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { keyName, PROVIDERS, providerOf } from '#lib/ai-providers.ts';
	import { keyFailureWords } from '#lib/key-failure.ts';
	import CodesLeft from '#lib/ui/CodesLeft.svelte';
	import Day from '#lib/ui/Day.svelte';
	import Moment from '#lib/ui/Moment.svelte';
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
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';
	import { oneAtATime } from '../team/submit.svelte.ts';
	import NoticeSettings from './NoticeSettings.svelte';
	import Tokens from './Tokens.svelte';
	import type { PageProps } from './$types';

	/**
	 * Who is signed in, the way back in, and the way out. The same calm rows as the dashboard; changing
	 * the password, saving the team's key and deleting the account each open a sheet of their own.
	 */
	let { data, form }: PageProps = $props();
	const CODES = 10;
	/** "Anthropic, OpenAI, … or DeepSeek". */
	const COMPANIES = `${PROVIDERS.slice(0, -1)
		.map((p) => p.name)
		.join(', ')} or ${PROVIDERS.at(-1)?.name}`;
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
	/** Whose the saved key is, and which company the sheet opens on: the one just refused, or the saved one. */
	const keyFrom = $derived(providerOf(data.key?.status?.provider));
	const keyChoice = $derived(
		(form?.where === 'key' ? form.chosen : undefined) ?? keyFrom?.id ?? 'anthropic'
	);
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
	// A refused key: back to its field, whose answer is right under it. Browsers leave the sheet scrolled
	// differently after an answer, and the answer must not be out of sight. Every answer is a new `form`;
	// the field takes focus only once its fieldset is no longer disabled for the request.
	$effect(() => {
		if (form?.where !== 'key' || !form.problem || keySave.pending) return;
		if (!keySheet?.matches(':popover-open')) return;
		const field = keySheet.querySelector<HTMLInputElement>('#key');
		field?.focus();
		keySheet.querySelector('#key-error')?.scrollIntoView({ block: 'nearest' });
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
		<TileRow icon="lock" title="How you sign in" href={resolve('/(app)/account/sign-in')}>
			Password, Google and GitHub.
		</TileRow>
		{#if passwordSaved}
			<p role="status" class={savedBox}>
				Your password is changed. Every other browser is signed out; this one stays signed in.
			</p>
		{/if}
	</section>

	{#if data.key}
		<section class="space-y-3" aria-labelledby="key-heading">
			<h2 id="key-heading" class={panelTitle}>Your team’s AI key</h2>
			{#if data.key.status && keyFrom}
				<TileRow
					icon="key"
					title="{keyName(keyFrom)} ending in {data.key.status.lastFour}"
					action={keyActions}
				>
					Saved on <Day at={data.key.status.setAt} />.
					{#if data.key.runs}
						Your team’s checks run on it, with {data.key.runs}.
					{:else if !data.key.here && data.key.offeredFor}
						It is saved, but this site does not run team keys, so nothing uses it here.
					{:else}
						No model from {keyFrom.name} has passed Kairan’s clash test yet, so it is not used.
					{/if}
				</TileRow>
				{#if data.key.status.failure && data.key.status.failedAt}
					<p role="alert" class={problemBox}>
						{keyFailureWords(data.key.status.failure)} Since <Moment
							at={data.key.status.failedAt}
						/>. Kairan does not use its own key in its place; checks go on when this key works again
						or you replace it.
					</p>
				{/if}
			{:else}
				<TileRow icon="key" title="No key saved" action={data.key.ready ? keyActions : undefined}>
					{#if data.key.ready}
						Your team can bring its own key from {COMPANIES}, paid by your team. Kairan uses it only
						for a model that has passed its clash test.
					{:else}
						Saving a key is not switched on for this site yet.
					{/if}
				</TileRow>
			{/if}
			<div class="space-y-1 text-sm text-mute" id="offered-models">
				{#if data.key.offered.length === 0}
					<p>
						No model has passed Kairan’s clash test yet, so a saved key is not used. Checks run on
						Kairan’s own key.
					</p>
				{:else}
					<p>Models that passed Kairan’s clash test, which a saved key may be used for:</p>
					<ul role="list" class="space-y-0.5">
						{#each data.key.offered as m (m.company + m.model)}
							<li>
								{m.model} ({m.company}): finds {Math.round(m.caught * 100)}% of clashes, flags
								correct {Math.round(m.correct * 100)}%, on {m.cases} cases, scored on {m.date}.
							</li>
						{/each}
					</ul>
				{/if}
			</div>
			{#if keySaved}
				<p role="status" class={savedBox}>Key saved.</p>
			{:else if keyRemoved}
				<p role="status" class={savedBox}>Key removed.</p>
			{:else if removeProblem}
				<p role="alert" class={problemBox}>{removeProblem}</p>
			{/if}
		</section>
	{/if}

	<!-- An account in no team has neither (ADR-0044 rule 5). -->
	{#if !data.solo}
		<NoticeSettings settings={data.noticeSettings} answer={form} />

		<Tokens keys={data.assistantKeys} answer={form} />
	{/if}

	<section class="space-y-3" aria-labelledby="codes-heading">
		<h2 id="codes-heading" class={panelTitle}>Recovery codes</h2>
		<CodesLeft left={data.codesLeft} />
		{#if data.lastReset}
			<p class="text-sm">
				Your access was last reset on {formatMoment(data.lastReset.at, zoneOf(data.timeZone))}
				by {data.lastReset.by ?? 'a restore of the team’s full copy'}.
			</p>
		{/if}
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

	<section class="space-y-3" aria-labelledby="privacy-heading">
		<h2 id="privacy-heading" class={panelTitle}>Privacy</h2>
		<TileRow icon="document" title="How Kairan treats your data" href={resolve('/privacy')}>
			What is kept, what goes to an AI company, and for how long.
		</TileRow>
	</section>

	<section class="space-y-3" aria-labelledby="danger-heading">
		<h2 id="danger-heading" class="{panelTitle} text-red">Danger zone</h2>
		<div class="rounded-2xl bg-red/6 px-4 ring-1 ring-red/25 ring-inset sm:px-5">
			<TileRow
				icon="trash"
				title="Delete your account"
				danger
				action={data.ownerMustWait || !data.hasPassword ? undefined : deleteAccount}
			>
				{#if data.solo}
					Signs you out everywhere and removes your sign-in. Your documents can then be read by
					nobody, and any link to them stops working. The words in them stay in Kairan’s record.
					This cannot be undone.
				{:else}
					Signs you out everywhere and removes your sign-in. What you wrote stays with your team.
					This cannot be undone.
				{/if}
			</TileRow>
			{#if data.ownerMustWait}
				<p class="pb-4 text-sm leading-relaxed sm:pl-15">{data.ownerMustWait}</p>
			{:else if !data.hasPassword}
				<p class="pb-4 text-sm leading-relaxed sm:pl-15">
					<a class="underline" href={resolve('/(app)/account/sign-in')}>
						Set a password first, then delete your account
					</a>.
				</p>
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
		<div class="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6">
			<fieldset disabled={busy.pending} class="min-w-0 space-y-4">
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
				{#if data.assistantKeys.length > 0}
					<input type="hidden" name="shown" value="1" />
					<p class="flex items-start gap-3">
						<input class="mt-1 size-5" id="withdraw" name="withdraw" type="checkbox" checked />
						<label for="withdraw">
							Also withdraw your assistant {data.assistantKeys.length === 1 ? 'key' : 'keys'}, so
							nobody who made one can still use {data.assistantKeys.length === 1 ? 'it' : 'them'}.
						</label>
					</p>
				{/if}
			</fieldset>
		</div>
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
		title={data.key.status ? 'Replace your team’s AI key' : 'Add your team’s AI key'}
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
			<div class="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6">
				<fieldset disabled={keySave.pending} class="min-w-0 space-y-4">
					<fieldset>
						<legend class="mb-3 font-sans text-sm font-semibold">The company it is from</legend>
						<div class="grid gap-2 sm:grid-cols-2">
							{#each PROVIDERS as p (p.id)}
								<label
									class="flex cursor-pointer items-start gap-3 rounded-xl bg-soft px-4 py-3 ring-1 ring-transparent transition duration-150 hover:ring-line has-checked:bg-hi has-checked:ring-mute"
								>
									<input
										type="radio"
										name="provider"
										value={p.id}
										checked={p.id === keyChoice}
										class="mt-1 size-4 flex-none accent-current"
									/>
									<span class="min-w-0">
										<span class="block text-sm font-semibold">{p.label}</span>
										<span class="block text-xs leading-relaxed break-words text-mute">
											{p.console}{p.starts ? ` · starts with ${p.starts}` : ''}
										</span>
									</span>
								</label>
							{/each}
						</div>
					</fieldset>
					<div>
						<label for="key">API key</label>
						<input
							class={input}
							id="key"
							name="key"
							type="password"
							autocomplete="off"
							spellcheck="false"
							aria-invalid={keyProblem ? 'true' : undefined}
							aria-describedby={keyProblem ? 'key-error key-hint' : 'key-hint'}
						/>
						{#if keyProblem}
							<p id="key-error" role="alert" class="mt-1 text-sm text-red">{keyProblem}</p>
						{/if}
						<p id="key-hint" class="mt-1 text-sm text-mute">
							Paste it as the company’s console shows it. Kairan sends text only to that company’s
							own address.
						</p>
					</div>
				</fieldset>
			</div>
			<div class="flex-none border-t border-line px-6 py-4">
				<button class="{solidLg} w-full" type="submit" disabled={keySave.pending}>Save key</button>
			</div>
		</form>
	</Sheet>
{/if}

{#if !data.ownerMustWait && data.hasPassword}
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
			<div class="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6">
				<fieldset disabled={leaving.pending} class="min-w-0 space-y-4">
					<ul class="list-disc space-y-1 pl-5 text-sm leading-relaxed text-mute">
						<li>You are signed out of every browser, this one too.</li>
						{#if data.solo}
							<li>Your sign-in, recovery codes and private drafts are removed.</li>
							<li>
								Your own documents can be read by nobody, and any link to them stops working. Their
								words stay in Kairan’s record, which does not allow deleting.
							</li>
						{:else}
							<li>
								Your sign-in, recovery codes and private drafts are removed, and you leave your
								team.
							</li>
							<li>
								What you wrote stays in your team’s documents and history, shown as a former member.
							</li>
						{/if}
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
			</div>
			<div class="flex-none border-t border-line px-6 py-4">
				<button class="{dangerSolidLg} w-full" type="submit" disabled={leaving.pending}>
					Delete my account
				</button>
			</div>
		</form>
	</Sheet>
{/if}
