<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import CodesLeft from '#lib/ui/CodesLeft.svelte';
	import { input, panelTitle, problemBox, savedBox, soft, solid } from '#lib/ui/styles.ts';
	import TileRow from '#lib/ui/TileRow.svelte';
	import { oneAtATime } from '../team/submit.svelte.ts';
	import type { PageProps } from './$types';

	/** Who is signed in, the way back in, and the way out. The same calm rows as the dashboard. */
	let { data, form }: PageProps = $props();
	const CODES = 10;
	const { submit, ...busy } = oneAtATime();
	const problems = $derived(form?.where === 'password' ? (form.problems ?? {}) : {});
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

<div class="space-y-12">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Your account</h1>
		<p class="mt-3 text-mute">Signed in as {data.account?.email}.</p>
	</div>

	<section class="space-y-3" aria-labelledby="password-heading">
		<h2 id="password-heading" class={panelTitle}>Password</h2>
		<form
			method="POST"
			action="?/password"
			use:enhance={submit}
			novalidate
			class="max-w-md space-y-4"
		>
			<fieldset disabled={busy.pending} class="min-w-0 space-y-4">
				{#if form?.where === 'password' && form.saved}
					<p role="status" class={savedBox}>
						Your password is changed. Every other browser is signed out; this one stays signed in.
					</p>
				{:else if problems.form}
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
				<button class={solid} type="submit">Change password</button>
			</fieldset>
		</form>
	</section>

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
</div>
