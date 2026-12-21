<script lang="ts">
	import { page } from '$app/state';
	import { PROVIDER_NAMES } from '#lib/sign-in.ts';
	import type { PageProps } from './$types';

	/** The stand-in for Google or GitHub on a computer (ADR-0045 rule 8): it asks which email to sign in as. */
	let { data, form }: PageProps = $props();
	const name = $derived(PROVIDER_NAMES[data.provider]);
	const field = 'mt-1 block min-h-11 w-full rounded-lg border border-edge bg-paper px-3';
	const solid =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-ink bg-ink px-4 font-semibold text-paper';
	const plain =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-edge bg-paper px-4 font-semibold';
</script>

<svelte:head>
	<title>{name} stand-in · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-[28rem] space-y-5 px-5 pt-[clamp(2rem,6vw,4rem)] pb-20">
	<h1 class="text-[clamp(1.75rem,6vw,2.5rem)] tracking-[-0.02em]">Sign in with {name}</h1>
	<p class="rounded-r-lg border-l-[3px] border-ink bg-soft px-3 py-2 text-sm">
		This is a stand-in for {name} that only exists on your computer. Nothing here is {name}.
	</p>
	{#if !data.asked}
		<p role="alert">This page is opened from the “Continue with {name}” button.</p>
	{:else}
		<form
			method="POST"
			action="?/allow{page.url.search ? `&${page.url.search.slice(1)}` : ''}"
			class="space-y-4"
		>
			{#if form?.problem}
				<p role="alert" class="rounded-r-lg border-l-[3px] border-red bg-soft px-3 py-2 text-sm">
					{form.problem}
				</p>
			{/if}
			<div>
				<label for="email">Which email do you sign in as?</label>
				<input class={field} id="email" name="email" type="email" autocomplete="off" required />
			</div>
			<p class="flex items-start gap-3">
				<input class="mt-1 size-5" id="verified" name="verified" type="checkbox" checked />
				<label for="verified">{name} has verified this email.</label>
			</p>
			<button class={solid} type="submit">Sign in as this email</button>
		</form>
		<form method="POST" action="?/deny{page.url.search ? `&${page.url.search.slice(1)}` : ''}">
			<button class={plain} type="submit">Cancel</button>
		</form>
	{/if}
</div>
