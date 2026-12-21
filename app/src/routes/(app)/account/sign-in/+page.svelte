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
	 * password for an account that has none. Connecting is a link that leaves for the provider; disconnecting is
	 * refused when it would leave no way in.
	 */
	let { data, form }: PageProps = $props();
	const problems = $derived(form?.where === 'password' ? (form.problems ?? {}) : {});
	const saved = $derived(form?.where === 'password' && form.saved === true);
	const connected = $derived(data.providers.filter((p) => p.linkedAt));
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
				{:else if item.canConnect}
					<!-- A fixed path, resolved. A full page load: it leaves for the provider. -->
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<a
						class={soft}
						href={`${item.provider === 'google' ? resolve('/signin/google') : resolve('/signin/github')}?connect=1`}
						data-sveltekit-reload
					>
						Connect
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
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
