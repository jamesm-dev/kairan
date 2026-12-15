<script lang="ts">
	import '@fontsource-variable/inter';
	import '@fontsource-variable/space-grotesk';
	import '../app.css';
	import { asset, resolve } from '$app/paths';
	import Logo from '#lib/ui/Logo.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={asset('favicon.svg')} type="image/svg+xml" />
</svelte:head>

<header>
	<a class="home" href={resolve('/')}>
		<span class="mark"><Logo /></span>
		Kairan
	</a>
</header>

<main>{@render children()}</main>

<style>
	header {
		border-bottom: 1px solid var(--line);
		padding: 0.5rem max(1.25rem, env(safe-area-inset-left));
	}
	.home {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2.75rem;
		font: 700 1.125rem/1 var(--font-display);
		text-decoration: none;
	}
	.mark {
		width: 1.75rem;
		height: 1.75rem;
	}
	main {
		max-width: 44rem;
		margin: 0 auto;
		padding: clamp(2rem, 6vw, 4rem) 1.25rem 5rem;
	}
</style>
