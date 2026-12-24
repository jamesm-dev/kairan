<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';
	import type { Problems } from '#lib/server/accounts/index.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const zone = $derived(zoneOf(data.timeZone));
	const problems: Problems = $derived(form && 'problems' in form ? (form.problems ?? {}) : {});

	const field =
		'block min-h-11 w-full rounded-lg border border-edge bg-paper px-3 transition-opacity duration-150 disabled:opacity-60';
	const input = `mt-1 ${field}`;
	const solid =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink bg-ink px-4 font-semibold text-paper no-underline not-disabled:hover:bg-ink/85';
</script>

<svelte:head>
	<title>{form?.done ? 'Your recovery codes' : 'Set a new password'} · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	{#if form?.done}
		<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">Your recovery codes</h1>
		<p>
			Your password is changed and you are signed out everywhere. Save these recovery codes
			somewhere safe: the old ones no longer work. Each new one lets you back in once if you forget
			your password. This is the only time they are shown.
		</p>
		<ul role="list" class="grid gap-1 rounded-xl border border-line bg-soft p-4 font-mono">
			{#each form.codes as code (code)}
				<li>{code}</li>
			{/each}
		</ul>
		<a class={solid} href={resolve('/signin')}>Sign in</a>
	{:else if !data.preview.ok}
		<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">This link does not work</h1>
		<p role="alert">{data.preview.problem}</p>
		<a class="underline underline-offset-2" href={resolve('/signin')}>Go to sign in</a>
	{:else}
		<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">Set a new password</h1>
		<p>
			This resets the access of <b class="font-semibold">{data.preview.email}</b> to the team
			{data.preview.teamName}. Every sign-in of this account ends, Google and GitHub are
			disconnected, its public links stop, and you get new recovery codes.
		</p>
		<form method="POST" class="space-y-4" novalidate>
			{#if problems.form}
				<p role="alert" class="rounded-r-lg border-l-[3px] border-red bg-soft px-3 py-2 text-sm">
					{problems.form}
				</p>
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
				{#if problems.password}
					<p id="password-error" class="mt-1 text-sm text-red">{problems.password}</p>
				{/if}
			</div>
			<div>
				<label for="again">Retype new password</label>
				<input
					class={input}
					id="again"
					name="again"
					type="password"
					autocomplete="new-password"
					aria-invalid={problems.confirm ? 'true' : undefined}
					aria-describedby={problems.confirm ? 'again-error' : undefined}
				/>
				{#if problems.confirm}
					<p id="again-error" class="mt-1 text-sm text-red">{problems.confirm}</p>
				{/if}
			</div>
			{#if data.preview.keys.length > 0}
				<input type="hidden" name="shown" value="1" />
				<div class="space-y-2">
					<h2 class="font-sans text-base font-semibold">Assistant keys on this account</h2>
					<ul role="list" class="space-y-1 rounded-xl border border-line bg-soft p-4 text-sm">
						{#each data.preview.keys as key (key.name)}
							<li>
								<b class="font-semibold">{key.name}</b>: made {formatMoment(key.createdAt, zone)},
								{key.lastUsedAt ? `last used ${formatMoment(key.lastUsedAt, zone)}` : 'never used'}
							</li>
						{/each}
					</ul>
					<p class="flex items-start gap-3">
						<input class="mt-1 size-5" id="withdraw" name="withdraw" type="checkbox" checked />
						<label for="withdraw">
							Withdraw {data.preview.keys.length === 1 ? 'this key' : 'all of these keys'}, so
							nobody who made one can still use it.
						</label>
					</p>
				</div>
			{/if}
			<button class={solid} type="submit">Set the password</button>
		</form>
	{/if}
</div>
