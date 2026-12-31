<script lang="ts">
	import '@fontsource-variable/inter';
	import '@fontsource-variable/space-grotesk';
	import '../app.css';
	import { onMount } from 'svelte';
	import { invalidate, onNavigate } from '$app/navigation';
	import { asset, resolve } from '$app/paths';
	import { page } from '$app/state';
	import { keepEarlyPicks } from '#lib/early-picks.ts';
	import { zoneOf } from '#lib/time-zone.ts';
	import Logo from '#lib/ui/Logo.svelte';
	import Wordmark from '#lib/ui/Wordmark.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// A signed-in person on the app's own pages has the shell (sidebar, its own <main>), not this header.
	const inShell = $derived(!!data.account && !!page.route.id?.startsWith('/(app)'));

	// What someone picked or typed before the script started is noted here, before the page is drawn, and
	// put back once it is: drawing it writes each form's values again (early-picks.ts).
	const putBack = typeof document === 'object' ? keepEarlyPicks() : null;

	// hooks.client.ts has saved the browser's zone by now. If the server wrote this page for another one (a
	// first visit, or a journey), load again once, so every time shows the reader's own zone without a reload.
	onMount(() => {
		putBack?.();
		const mine = zoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone);
		if (mine !== data.timeZone) void invalidate('app:zone');
	});

	// Pages fade and slide into each other where the browser can do it, unless the person asked for
	// less motion or only the query or the hash changed.
	onNavigate((navigation) => {
		if (!document.startViewTransition) return;
		// WebKit (Safari, every iPhone browser) left a navigation waiting for its transition, now and then,
		// on the phone browser tests: the page stayed put after a sign-in or a link. Until that is
		// understood, only Chromium fades pages; everywhere else the page simply changes.
		if (!/\bChrom(e|ium)\//.test(navigator.userAgent)) return;
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		if (!navigation.to || navigation.from?.url.pathname === navigation.to.url.pathname) return;
		return new Promise((done) => {
			const transition = document.startViewTransition(async () => {
				done();
				await navigation.complete;
			});
			// However the transition ends or is skipped, the navigation is never left waiting for it.
			transition.ready.catch(() => {});
			transition.finished.then(done, done);
		});
	});
</script>

<svelte:head>
	<link rel="icon" href={asset('favicon.svg')} type="image/svg+xml" />
</svelte:head>

{#if inShell}
	{@render children()}
{:else}
	<!-- The developer dashboard has its own sidebar and, by its design, no page header. -->
	{#if !page.route.id?.startsWith('/management')}
		<header
			class="border-b border-line py-2 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
		>
			<div class="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
				<!-- Sizes from the spec page's sidebar: a 26px mark and a 17px word logo, 10px apart.
				Home is the dashboard for someone signed in, and the landing page for everyone else. -->
				<a
					class="inline-flex min-h-11 items-center gap-2.5 text-[1.0625rem]"
					href={data.account ? resolve('/(app)/dashboard') : resolve('/')}
				>
					<span class="size-6.5 flex-none"><Logo /></span>
					<Wordmark />
				</a>
				<!-- Plain links, so they work before any script has loaded. Signing out lives in the sidebar. -->
				{#if data.account}
					<a
						class="inline-flex min-h-11 items-center bg-transparent px-3 text-sm font-semibold hover:underline"
						href={resolve('/(app)/dashboard')}
					>
						Dashboard
					</a>
				{:else}
					<a
						class="inline-flex min-h-11 items-center bg-transparent px-3 text-sm font-semibold hover:underline"
						href={resolve('/signin')}
					>
						Sign in
					</a>
				{/if}
			</div>
		</header>
	{/if}

	<!-- Each page sets its own width: the landing page runs edge to edge, documents keep a column. -->
	<main>{@render children()}</main>
{/if}
