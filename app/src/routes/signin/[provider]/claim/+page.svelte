<script lang="ts">
	import { resolve } from '$app/paths';
	import SignInResult from '#lib/ui/SignInResult.svelte';
	import type { PageProps } from './$types';

	/**
	 * Claiming an account (ADR-0049 rule 4). Google or GitHub has just shown the person to own an email that a Kairan
	 * account holds, and nobody ever showed that account to own it: it may be theirs, made with a password, or
	 * someone else's who used their address. Plain HTML, no script (+page.ts).
	 */
	let { data, form }: PageProps = $props();

	const solid =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink bg-ink px-4 font-semibold text-paper no-underline not-disabled:hover:bg-ink/85';
	const outline =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink px-4 font-semibold no-underline';
	const heading = 'text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]';
	const sub = 'text-lg font-semibold';
</script>

<svelte:head>
	{#if !form && data.open}
		<title>Is this account yours? · Kairan</title>
		<meta name="robots" content="noindex" />
	{/if}
</svelte:head>

{#if form}
	<SignInResult data={form} />
{:else if data.open}
	<div class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
		<h1 class={heading}>Is this account yours?</h1>
		<p>
			There is already a Kairan account for <strong>{data.email}</strong>. It was made with a
			password, and nobody has shown Kairan that this email is theirs. {data.provider} just did.
		</p>
		<h2 class={sub}>If you made it</h2>
		<p>Sign in with its password, then connect {data.provider} on your Account page.</p>
		<a class={outline} href={resolve('/signin')}>Sign in with your password</a>
		<h2 class={sub}>If you did not</h2>
		<p>
			Someone may have used your email. You can take the account over: Kairan clears its password,
			signs out every browser, replaces its recovery codes, disconnects any other Google or GitHub
			account, withdraws its assistants’ keys and stops its public links. Its documents and teams
			stay, and are yours from now on.
		</p>
		<form method="POST">
			<button class={solid} type="submit">Take over this account</button>
		</form>
	</div>
{:else}
	<SignInResult data={{ ok: false, message: data.message, provider: data.provider, to: null }} />
{/if}

<style>
	/* As on the callback page: the site's header could say "Sign in" to someone this page has just signed in. */
	:global(header) {
		display: none;
	}
</style>
