<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { Problems } from '#lib/server/accounts/index.ts';
	import OtherSignIns from '#lib/ui/OtherSignIns.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	// Both sources, as the sign-in page keeps them: signing up changes this page's data, which can empty one of them,
	// and the recovery codes are shown only once.
	const answer = $derived((page.form ?? form) as PageProps['form']);
	const problems: Problems = $derived(
		answer && 'problems' in answer ? (answer.problems ?? {}) : {}
	);
	const codes = $derived(answer && 'codes' in answer ? answer.codes : null);

	const field =
		'block min-h-11 w-full rounded-lg border border-edge bg-paper px-3 transition-opacity duration-150 disabled:opacity-60';
	const input = `mt-1 ${field}`;
	const solid =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink bg-ink px-4 font-semibold text-paper no-underline not-disabled:hover:bg-ink/85';
	const quiet = 'underline underline-offset-2';
	const heading = 'text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]';
</script>

<svelte:head>
	<title>Start your team · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet formProblem()}
	{#if problems.form}
		<p role="alert" class="rounded-r-lg border-l-[3px] border-red bg-soft px-3 py-2 text-sm">
			{problems.form}
		</p>
	{/if}
{/snippet}

<div class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	{#if !data.preview.ok}
		<h1 class={heading}>This link does not work</h1>
		<p role="alert">{data.preview.problem}</p>
		<a class={quiet} href={resolve('/request-access')}>Ask for access</a>
	{:else}
		{@const preview = data.preview}
		{#if codes}
			<h1 class={heading}>Your recovery codes</h1>
			<p>
				Save these recovery codes somewhere safe. Each one lets you back in once if you forget your
				password. This is the only time they are shown.
			</p>
			<ul role="list" class="grid gap-1 rounded-xl border border-line bg-soft p-4 font-mono">
				{#each codes as code (code)}
					<li>{code}</li>
				{/each}
			</ul>
		{:else}
			<h1 class={heading}>Start your team</h1>
		{/if}

		{#if data.signedInAs === null}
			<p>
				Your request for the team <b class="font-semibold">{preview.teamName}</b> was approved.
				{data.exists ? 'Sign in' : 'Choose a password'} as
				<b class="font-semibold">{preview.email}</b> to start it.
			</p>
			<form
				method="POST"
				action={data.exists ? '?/password' : '?/create'}
				class="space-y-4"
				novalidate
			>
				{@render formProblem()}
				<div>
					<label for="email">Email</label>
					<input
						class="{input} bg-soft"
						id="email"
						type="email"
						value={preview.email}
						autocomplete="username"
						readonly
					/>
				</div>
				<div>
					<label for="password">Password</label>
					<input
						class={input}
						id="password"
						name="password"
						type="password"
						autocomplete={data.exists ? 'current-password' : 'new-password'}
						aria-invalid={problems.password ? 'true' : undefined}
						aria-describedby={problems.password ? 'password-error' : undefined}
					/>
					{#if problems.password}<p id="password-error" class="mt-1 text-sm text-red">
							{problems.password}
						</p>{/if}
				</div>
				{#if !data.exists}
					<div>
						<label for="confirm">Retype password</label>
						<input
							class={input}
							id="confirm"
							name="confirm"
							type="password"
							autocomplete="new-password"
							aria-invalid={problems.confirm ? 'true' : undefined}
							aria-describedby={problems.confirm ? 'confirm-error' : undefined}
						/>
						{#if problems.confirm}<p id="confirm-error" class="mt-1 text-sm text-red">
								{problems.confirm}
							</p>{/if}
					</div>
				{/if}
				<button class={solid} type="submit">{data.exists ? 'Sign in' : 'Create account'}</button>
			</form>
			<OtherSignIns providers={data.providers} to={page.url.pathname} />
		{:else if data.signedInAs !== preview.email}
			<p role="alert">
				This link is for <b class="font-semibold">{preview.email}</b>, and you are signed in as
				<b class="font-semibold">{data.signedInAs}</b>. Sign out, then open the link again and use
				the address it names.
			</p>
			<form method="POST" action={resolve('/signout')}>
				<button class={solid} type="submit">Sign out</button>
			</form>
		{:else if data.inTeam}
			<p role="alert">
				You already belong to a team. Leave that team first (the Account page says how), then open
				this link again to start <b class="font-semibold">{preview.teamName}</b>.
			</p>
			<a class={quiet} href={resolve('/(app)/dashboard')}>Go to the dashboard</a>
		{:else}
			<p>
				Your request for the team <b class="font-semibold">{preview.teamName}</b> was approved. You will
				be its owner.
			</p>
			<form method="POST" action="?/start" class="space-y-4">
				{@render formProblem()}
				<button class={solid} type="submit">Start {preview.teamName}</button>
			</form>
		{/if}
	{/if}
</div>
