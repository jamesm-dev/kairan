<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import OtherSignIns from '#lib/ui/OtherSignIns.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import type { Problems } from '#lib/server/accounts/index.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// The answer to the last step. Both sources are needed; keep both.
	// - `page.form` first: when an answer arrives, SvelteKit empties the `form` prop for one render
	//   before it sets it (applyAction), and the step would flash back to "email" and replay its
	//   entrance, so a failed password would look like a reload. `page.form` has the answer at once.
	// - `form` as the fallback: `page.form` is itself emptied when an invalidation changes the page's
	//   data, which happens right after an account is created and the header learns who is signed
	//   in. The prop keeps the answer, and with it the recovery codes, which are shown only once.
	const answer = $derived((page.form ?? form) as PageProps['form']);
	const step = $derived(answer?.step ?? 'email');
	const email = $derived(answer?.email ?? '');
	const problems: Problems = $derived(answer?.problems ?? {});
	// Where to go once signed in, from the address that sent the person here, through every step.
	const to = $derived(answer?.to ?? data.to);

	// While an answer is on its way, every field and button rests, dimmed, so nothing looks stuck.
	const field =
		'block min-h-11 w-full rounded-lg border border-edge bg-paper px-3 transition-opacity duration-150 disabled:opacity-60';
	const input = `mt-1 ${field}`;
	const button =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border px-4 font-semibold transition-[background-color,opacity] duration-150 disabled:cursor-progress disabled:opacity-70';
	const solid = `${button} border-ink bg-ink text-paper not-disabled:hover:bg-ink/85`;
	const quiet = 'underline underline-offset-2 disabled:cursor-progress disabled:opacity-60';

	let card: HTMLElement | undefined = $state();

	/**
	 * With script, the next step replaces this one in place, so focus goes to it: to the field that
	 * needs fixing if there is one (its message is linked to it, so a screen reader reads both), else
	 * to the step's first field, else to its heading. One query per choice, because a single query
	 * returns the first match in the page, which would always be the heading above the fields.
	 */
	async function moveFocus() {
		await tick();
		const target =
			card?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
			card?.querySelector<HTMLElement>('input:not([readonly]):not([type="hidden"])') ??
			card?.querySelector<HTMLElement>('[data-first]');
		target?.focus();
	}

	// One answer at a time. A double click on "Create account" would otherwise send two requests: the
	// first makes the account and its recovery codes, the second ("there is already an account")
	// arrives after and replaces the only screen that shows them. A second "Sign in" would leave an
	// extra session behind. Without script the browser sends what it sends.
	// `busy` is the step whose answer is on its way: its field shows the spinner. Every field is
	// disabled meanwhile, which is safe: the form's values were read before this runs.
	let busy: string | null = $state(null);
	const pending = $derived(busy !== null);

	// Said to a screen reader while waiting, since the spinner is only a picture.
	const waiting: Record<string, string> = {
		email: 'Checking your email…',
		password: 'Signing in…',
		create: 'Creating your account…',
		recover: 'Checking your recovery code…',
		forgot: 'One moment…'
	};

	const submit: SubmitFunction = ({ action, formElement, cancel }) => {
		if (pending) {
			cancel();
			return;
		}
		busy = action.search.replace(/^\?\//, '');
		return async ({ result, update }) => {
			try {
				if (result.type === 'success') {
					await update({ refreshAll: false });
					// Only creating an account starts a session without leaving the page: the header reads
					// it again, and the codes stay on screen.
					if (result.data?.step === 'codes') await invalidate('app:account');
				} else {
					await update();
					// The step stays in place, so a refused password would still be in its box: empty it,
					// so the next try starts clean. The email and a recovery code stay.
					if (result.type === 'failure') {
						for (const field of formElement.querySelectorAll<HTMLInputElement>(
							'input[type="password"]'
						))
							field.value = '';
					}
				}
			} finally {
				busy = null;
			}
			await moveFocus();
		};
	};

	const titles = {
		email: 'Sign in or create an account',
		password: 'Welcome back',
		create: 'Create your account',
		recover: 'Use a recovery code',
		codes: 'Your recovery codes'
	};
</script>

<svelte:head>
	<title>{titles[step]} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<!-- Keyed on the answer: each new answer is a new message, so it animates in even with the same words. -->
{#snippet error(name: 'email' | 'password' | 'confirm' | 'code')}
	{#key answer}
		{#if problems[name]}
			<p id="{name}-error" class="problem-in mt-1 text-sm text-red">{problems[name]}</p>
		{/if}
	{/key}
{/snippet}

{#snippet formProblem()}
	{#key answer}
		{#if problems.form}
			<p
				role="alert"
				class="problem-in rounded-r-lg border-l-[3px] border-red bg-soft px-3 py-2 text-sm"
			>
				{problems.form}
			</p>
		{/if}
	{/key}
{/snippet}

<!-- The address, kept for the next step. Read-only, so a password manager still sees the username. -->
{#snippet who()}
	<div>
		<label for="email">Email</label>
		<input
			class="{input} bg-soft"
			id="email"
			name="email"
			type="email"
			value={email}
			autocomplete="username"
			readonly
		/>
		<p class="mt-2 text-sm">
			<!-- resolve() plus a path the server has checked -->
			<!-- eslint-disable svelte/no-navigation-without-resolve -->
			<a
				class={quiet}
				href={to ? `${resolve('/signin')}?to=${encodeURIComponent(to)}` : resolve('/signin')}
			>
				Use a different email
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</p>
	</div>
{/snippet}

<!-- Inside the field on the right, while this step's answer is on its way. -->
{#snippet spin(action: string)}
	{#if busy === action}
		<span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-mute">
			<Spinner />
		</span>
	{/if}
{/snippet}

<!-- The way back to the page that asked for sign-in. The server checks it again: only a path here. -->
{#snippet back()}
	{#if to}<input type="hidden" name="to" value={to} />{/if}
{/snippet}

<div bind:this={card} class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	<p role="status" class="sr-only">{busy ? waiting[busy] : ''}</p>
	<!-- Each step fades and slides in: the key makes a new step a new element. -->
	{#key step}
		<div class="step-in space-y-5">
			<h1 data-first tabindex="-1" class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">
				{titles[step]}
			</h1>

			{#if step === 'email'}
				<form method="POST" action="?/email" use:enhance={submit} novalidate>
					<fieldset disabled={pending} class="min-w-0 space-y-4">
						{@render back()}
						{@render formProblem()}
						<div>
							<label for="email">Email</label>
							<!-- Each step's first field is marked autofocus: the page's only job is this form, and
						SvelteKit focuses the marked field after every answer and every visit, so Enter on the
						email lands in the password box and "Use a different email" lands here. -->
							<div class="relative mt-1">
								<!-- svelte-ignore a11y_autofocus -->
								<input
									class="{field} pr-11"
									id="email"
									name="email"
									type="email"
									value={email || undefined}
									autocomplete="email"
									autofocus
									aria-invalid={problems.email ? 'true' : undefined}
									aria-describedby={problems.email ? 'email-error' : undefined}
								/>
								{@render spin('email')}
							</div>
							{@render error('email')}
						</div>
						<button class={solid} type="submit">Continue</button>
					</fieldset>
				</form>

				<OtherSignIns providers={data.providers} {to} />
				{#if data.demo}
					<p class="rounded-r-lg border-l-[3px] border-ink bg-soft px-3 py-2 text-sm">
						Trying it out? Use the demo account: <b class="font-semibold">{data.demo.email}</b> /
						<b class="font-semibold">{data.demo.password}</b>
					</p>
				{/if}
			{:else if step === 'password'}
				<form method="POST" action="?/password" use:enhance={submit} novalidate>
					<fieldset disabled={pending} class="min-w-0 space-y-4">
						{@render back()}
						{@render formProblem()}
						{@render who()}
						<div>
							<label for="password">Password</label>
							<div class="relative mt-1">
								<!-- svelte-ignore a11y_autofocus -->
								<input
									class="{field} pr-11"
									id="password"
									name="password"
									type="password"
									autocomplete="current-password"
									autofocus
									aria-invalid={problems.password ? 'true' : undefined}
									aria-describedby={problems.password ? 'password-error' : undefined}
								/>
								{@render spin('password')}
							</div>
							{@render error('password')}
						</div>
						<button class={solid} type="submit">Sign in</button>
					</fieldset>
				</form>
				<OtherSignIns providers={data.providers} {to} />
				<form method="POST" action="?/forgot" use:enhance={submit}>
					{@render back()}
					<input type="hidden" name="email" value={email} />
					<button class="{quiet} min-h-11" type="submit" disabled={pending}>
						Forgot your password? Use a recovery code
					</button>
				</form>
			{:else if step === 'create'}
				<form method="POST" action="?/create" use:enhance={submit} novalidate>
					<fieldset disabled={pending} class="min-w-0 space-y-4">
						{@render back()}
						<p>
							No account for <b class="font-semibold">{email}</b> yet. Choose a password to create one.
						</p>
						{@render formProblem()}
						{@render who()}
						<div>
							<label for="password">Password</label>
							<!-- svelte-ignore a11y_autofocus -->
							<input
								class={input}
								id="password"
								name="password"
								type="password"
								autocomplete="new-password"
								autofocus
								aria-invalid={problems.password ? 'true' : undefined}
								aria-describedby={problems.password ? 'password-error' : undefined}
							/>
							{@render error('password')}
						</div>
						<div>
							<label for="confirm">Retype password</label>
							<div class="relative mt-1">
								<input
									class="{field} pr-11"
									id="confirm"
									name="confirm"
									type="password"
									autocomplete="new-password"
									aria-invalid={problems.confirm ? 'true' : undefined}
									aria-describedby={problems.confirm ? 'confirm-error' : undefined}
								/>
								{@render spin('create')}
							</div>
							{@render error('confirm')}
						</div>
						<button class={solid} type="submit">Create account</button>
					</fieldset>
				</form>
				<OtherSignIns providers={data.providers} {to} />
				<p class="text-sm text-mute">
					An account made here has no team. To start a team,
					<a class={quiet} href={resolve('/request-access')}>ask for access</a>.
				</p>
			{:else if step === 'recover'}
				<form method="POST" action="?/recover" use:enhance={submit} novalidate>
					<fieldset disabled={pending} class="min-w-0 space-y-4">
						{@render back()}
						{@render formProblem()}
						{@render who()}
						<div>
							<label for="code">Recovery code</label>
							<!-- svelte-ignore a11y_autofocus -->
							<input
								class="{input} font-mono"
								id="code"
								name="code"
								type="text"
								autocomplete="one-time-code"
								autofocus
								autocapitalize="none"
								spellcheck="false"
								aria-invalid={problems.code ? 'true' : undefined}
								aria-describedby={problems.code ? 'code-error' : undefined}
							/>
							{@render error('code')}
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
								aria-describedby={problems.password ? 'password-error' : undefined}
							/>
							{@render error('password')}
						</div>
						<div>
							<label for="confirm">Retype new password</label>
							<div class="relative mt-1">
								<input
									class="{field} pr-11"
									id="confirm"
									name="confirm"
									type="password"
									autocomplete="new-password"
									aria-invalid={problems.confirm ? 'true' : undefined}
									aria-describedby={problems.confirm ? 'confirm-error' : undefined}
								/>
								{@render spin('recover')}
							</div>
							{@render error('confirm')}
						</div>
						<input type="hidden" name="shown" value="1" />
						<p class="flex items-start gap-3">
							<input class="mt-1 size-5" id="withdraw" name="withdraw" type="checkbox" checked />
							<label for="withdraw">
								Withdraw any assistant keys on this account, so nobody who made one can still use
								it.
							</label>
						</p>
						<p class="text-sm text-mute">
							Every other browser is signed out, and Google and GitHub are disconnected: connect
							yours again on your Account page.
						</p>
						<button class={solid} type="submit">Sign in</button>
					</fieldset>
				</form>
			{:else}
				<p>
					Save these recovery codes somewhere safe. Each one lets you back in once if you forget
					your password. This is the only time they are shown.
				</p>
				<ul role="list" class="grid gap-1 rounded-xl border border-line bg-soft p-4 font-mono">
					{#each answer?.codes ?? [] as code (code)}
						<li>{code}</li>
					{/each}
				</ul>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- `to` is a path on this site, checked by the server -->
				<a class="{solid} no-underline" href={to ?? resolve('/(app)/dashboard')}>Continue</a>
			{/if}
		</div>
	{/key}
	<p class="text-sm text-mute">
		<a class={quiet} href={resolve('/privacy')}>How Kairan treats your data</a>
	</p>
</div>
