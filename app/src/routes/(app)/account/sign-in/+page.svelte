<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Moment from '#lib/ui/Moment.svelte';
	import TileRow from '#lib/ui/TileRow.svelte';
	import {
		danger,
		input,
		panelTitle,
		problemBox,
		savedBox,
		soft,
		solidLg
	} from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	/**
	 * How you sign in (ADR-0045 rule 6, TSK-5C104C): Google and GitHub, each connected or not, and a first
	 * password for an account that has none. Connecting is a plain form, not a link: the person shows it is them
	 * (their password, or a recent sign-in, ADR-0049 rule 1), then the browser leaves for the provider. Disconnecting
	 * is refused when it would leave no way in.
	 */
	let { data, form }: PageProps = $props();
	const problems = $derived(form?.where === 'password' ? (form.problems ?? {}) : {});
	const saved = $derived(form?.where === 'password' && form.saved === true);
	const connected = $derived(data.providers.filter((p) => p.linkedAt));
	const connectable = $derived(data.providers.filter((p) => !p.linkedAt && p.canConnect));
	const connectProblem = $derived(form?.where === 'connect' ? form : null);
	const disconnectedNow = $derived(
		form?.where === 'disconnect' && form.done === true ? form.provider : null
	);
</script>

<svelte:head>
	<title>How you sign in · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet error(name: 'password' | 'confirm')}
	{#if problems[name]}
		<p id="{name}-error" class="mt-1 text-sm text-red">{problems[name]}</p>
	{/if}
{/snippet}

<div class="space-y-12">
	<div>
		<p class="text-sm">
			<a class="underline underline-offset-2" href={resolve('/(app)/account')}>Your account</a>
		</p>
		<h1 class="mt-2 text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">How you sign in</h1>
		<p class="mt-3 text-mute">
			{data.hasPassword
				? 'You can sign in with your password'
				: 'You have no password'}{connected.length > 0
				? `${data.hasPassword ? ' or' : ': you sign in with'} ${connected.map((p) => p.name).join(' or ')}`
				: ''}.
		</p>
	</div>

	<section class="space-y-3" aria-labelledby="providers-heading">
		<h2 id="providers-heading" class={panelTitle}>Google and GitHub</h2>
		{#if disconnectedNow}
			<p role="status" class={savedBox}>
				{data.providers.find((p) => p.provider === disconnectedNow)?.name} is disconnected.
			</p>
		{/if}
		{#each data.providers as item (item.provider)}
			{#snippet action()}
				{#if item.linkedAt}
					<form method="POST" action="?/disconnect" use:enhance>
						<input type="hidden" name="provider" value={item.provider} />
						<button class={danger} type="submit">Disconnect</button>
					</form>
				{/if}
			{/snippet}
			<TileRow icon="person" title={item.name} {action}>
				{#if item.linkedAt}
					Connected <Moment at={item.linkedAt} />.
				{:else if item.canConnect}
					Not connected.
				{:else}
					Not set up on this site.
				{/if}
			</TileRow>
			{#if form?.where === 'disconnect' && form.provider === item.provider && form.problem}
				<p role="alert" class={problemBox}>{form.problem}</p>
			{/if}
		{/each}
		{#if connectable.length > 0}
			<!-- Not enhanced: a full page load, as the browser leaves for the provider. -->
			<form method="POST" action="?/connect" novalidate class="max-w-[28rem] space-y-3">
				{#if connectProblem?.field === 'form'}
					<p role="alert" class={problemBox}>{connectProblem.problem}</p>
				{/if}
				{#if data.hasPassword}
					<div>
						<label for="current">Your password</label>
						<input
							class={input}
							id="current"
							name="current"
							type="password"
							autocomplete="current-password"
							aria-invalid={connectProblem?.field === 'current' ? 'true' : undefined}
							aria-describedby={connectProblem?.field === 'current' ? 'current-error' : undefined}
						/>
						{#if connectProblem?.field === 'current'}
							<p id="current-error" class="mt-1 text-sm text-red">{connectProblem.problem}</p>
						{/if}
					</div>
					<p class="text-sm text-mute">
						Connecting adds a way into your account, so it asks for your password first.
					</p>
				{:else}
					<p class="text-sm text-mute">
						Connecting adds a way into your account, so it needs a sign-in from the last
						{data.recentMinutes} minutes.
					</p>
				{/if}
				<div class="flex flex-wrap gap-2">
					{#each connectable as item (item.provider)}
						<button class={soft} type="submit" name="provider" value={item.provider}>
							Connect {item.name}
						</button>
					{/each}
				</div>
			</form>
		{/if}
		<p class="text-sm text-mute">
			Kairan keeps only each one’s id and the email it checked, and when you connected it. Never its
			token, your name or your picture.
		</p>
	</section>

	{#if saved}
		<p role="status" class={savedBox}>Your password is set. You can now sign in with it as well.</p>
	{/if}

	{#if !data.hasPassword}
		<section class="space-y-3" aria-labelledby="password-heading">
			<h2 id="password-heading" class={panelTitle}>Set a password</h2>
			<p class="text-sm text-mute">
				Add a password so you can sign in without Google or GitHub, and so a recovery code can set a
				new one.
			</p>
			<form
				method="POST"
				action="?/password"
				use:enhance
				novalidate
				class="max-w-[28rem] space-y-4"
			>
				{#if problems.form}
					<p role="alert" class={problemBox}>{problems.form}</p>
				{/if}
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
				<button class={solidLg} type="submit">Set password</button>
			</form>
		</section>
	{/if}
</div>
