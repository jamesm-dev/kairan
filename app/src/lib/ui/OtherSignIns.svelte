<script lang="ts">
	import { resolve } from '$app/paths';

	/**
	 * "Continue with Google" and "Continue with GitHub" (ADR-0045, TSK-35B451), for the providers that are set up
	 * and no others: plain links, so they work without script. `to` is the page to return to, a path the server
	 * has checked. With neither provider on, nothing shows.
	 */
	let { providers = [], to = null }: { providers?: ('google' | 'github')[]; to?: string | null } =
		$props();

	const NAMES = { google: 'Google', github: 'GitHub' } as const;
	const button =
		'inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-edge bg-paper px-4 font-semibold no-underline transition-colors duration-150 hover:bg-soft';
	const query = $derived(to ? `?to=${encodeURIComponent(to)}` : '');
</script>

{#if providers.length > 0}
	<p class="flex items-center gap-3 text-sm text-mute" aria-hidden="true">
		<span class="h-px flex-1 bg-line"></span>or<span class="h-px flex-1 bg-line"></span>
	</p>
	<div class="space-y-3">
		{#each providers as provider (provider)}
			<!-- A fixed path, resolved, plus the checked return path. A full page load: it leaves for the provider. -->
			<!-- eslint-disable svelte/no-navigation-without-resolve -->
			<a
				class={button}
				href={`${provider === 'google' ? resolve('/signin/google') : resolve('/signin/github')}${query}`}
				data-sveltekit-reload
			>
				Continue with {NAMES[provider]}
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/each}
	</div>
{/if}
