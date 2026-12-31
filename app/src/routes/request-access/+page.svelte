<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
	const problems = $derived(form && 'problems' in form ? (form.problems ?? {}) : {});
	const typed = $derived(form && 'typed' in form ? form.typed : null);

	const input =
		'mt-1 block min-h-11 w-full rounded-lg border border-edge bg-paper px-3 transition-opacity duration-150 disabled:opacity-60';
	const solid =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink bg-ink px-4 font-semibold text-paper no-underline not-disabled:hover:bg-ink/85 disabled:cursor-progress disabled:opacity-70';
	let pending = $state(false);
</script>

<svelte:head>
	<title>Ask for access · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	{#if form?.done}
		<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">Thank you</h1>
		<p role="status">
			Your request is in. If it is approved, we will send a link to the address you gave, and the
			link lets you finish signing up and start your team.
		</p>
		<a class="underline underline-offset-2" href={resolve('/signin')}>Back to sign in</a>
	{:else}
		<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">Ask for access</h1>
		<p>
			Teams on Kairan are by invitation. Tell us who you are and what team you want to start. If you
			are approved, you get a link by email to finish signing up.
		</p>
		<form
			method="POST"
			class="space-y-4"
			novalidate
			use:enhance={() => {
				pending = true;
				return async ({ update }) => {
					await update({ reset: false });
					pending = false;
				};
			}}
		>
			<fieldset disabled={pending} class="min-w-0 space-y-4">
				{#if problems.form}
					<p role="alert" class="rounded-r-lg border-l-[3px] border-red bg-soft px-3 py-2 text-sm">
						{problems.form}
					</p>
				{/if}
				<div>
					<label for="email">Email</label>
					<input
						class={input}
						id="email"
						name="email"
						type="email"
						autocomplete="email"
						value={typed?.email ?? ''}
						aria-invalid={problems.email ? 'true' : undefined}
						aria-describedby={problems.email ? 'email-error' : undefined}
					/>
					{#if problems.email}<p id="email-error" class="mt-1 text-sm text-red">
							{problems.email}
						</p>{/if}
				</div>
				<div>
					<label for="role">Your role</label>
					<input
						class={input}
						id="role"
						name="role"
						autocomplete="organization-title"
						maxlength="100"
						value={typed?.role ?? ''}
						aria-invalid={problems.role ? 'true' : undefined}
						aria-describedby={problems.role ? 'role-error' : undefined}
					/>
					{#if problems.role}<p id="role-error" class="mt-1 text-sm text-red">
							{problems.role}
						</p>{/if}
				</div>
				<div>
					<label for="teamName">Company or team name</label>
					<input
						class={input}
						id="teamName"
						name="teamName"
						autocomplete="organization"
						maxlength="100"
						value={typed?.teamName ?? ''}
						aria-invalid={problems.teamName ? 'true' : undefined}
						aria-describedby={problems.teamName ? 'teamName-error' : undefined}
					/>
					{#if problems.teamName}<p id="teamName-error" class="mt-1 text-sm text-red">
							{problems.teamName}
						</p>{/if}
				</div>
				<button class={solid} type="submit">Ask for access</button>
			</fieldset>
		</form>
		<p class="text-sm text-mute">
			Just want to write for yourself? <a
				class="underline underline-offset-2"
				href={resolve('/signin')}
			>
				Create an account
			</a>
			with no team.
		</p>
	{/if}
</div>
