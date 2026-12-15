<script lang="ts">
	import '@fontsource-variable/inter';
	import '@fontsource-variable/space-grotesk';
	import '../app.css';
	import { asset, resolve } from '$app/paths';
	import { page } from '$app/state';
	import Logo from '#lib/ui/Logo.svelte';
	import Wordmark from '#lib/ui/Wordmark.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={asset('favicon.svg')} type="image/svg+xml" />
</svelte:head>

<!-- The developer dashboard has its own sidebar and, by its design, no page header. -->
{#if !page.route.id?.startsWith('/management')}
	<header class="border-b border-line px-[max(1.25rem,env(safe-area-inset-left))] py-2">
		<!-- Sizes from the spec page's sidebar: a 26px mark and a 17px word logo, 10px apart. -->
		<a class="inline-flex min-h-11 items-center gap-2.5 text-[1.0625rem]" href={resolve('/')}>
			<span class="size-6.5 flex-none"><Logo /></span>
			<Wordmark />
		</a>
	</header>
{/if}

<!-- Each page sets its own width: the landing page runs edge to edge, documents keep a column. -->
<main>{@render children()}</main>
