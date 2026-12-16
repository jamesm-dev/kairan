<script lang="ts">
	import { shareClass } from '#lib/activity.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Logo from '#lib/ui/Logo.svelte';
	import Sidebar from '#lib/ui/Sidebar.svelte';
	import { resolve } from '$app/paths';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// Every page in this group sits in this one container, signed in or not, so they all share one
	// width and one left edge. Pages set no width or outer padding of their own.
	const container = 'mx-auto w-full max-w-4xl px-5 pt-[clamp(2rem,6vw,4rem)] pb-20 sm:px-8';
</script>

<!--
	The signed-in shell: a sidebar on a laptop, a top bar and a menu panel on a phone. A visitor who is
	not signed in (a shared document) gets the page alone, under the public header.
-->
{#if data.account}
	<div class="min-h-dvh md:flex">
		<header
			class="vt-bar sticky top-0 z-10 flex items-center justify-between border-b border-line bg-paper py-1 pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] md:hidden"
		>
			<a class="inline-flex min-h-11 items-center gap-2.5 px-2" href={resolve('/(app)/dashboard')}>
				<span class="size-6.5 flex-none"><Logo /></span>
				<span class="sr-only">Kairan</span>
			</a>
			<button
				type="button"
				popovertarget="app-sidebar"
				class="inline-flex min-h-11 items-center gap-2 rounded-lg bg-transparent px-3 font-semibold transition-colors duration-150 hover:bg-soft"
			>
				<Icon name="menu" />
				Menu
			</button>
		</header>

		<Sidebar email={data.account.email} initial={data.sidebar} />

		<!-- A page with the activity panel docked beside it (ADR-0018) leaves it room from xl up. The
		     panel's width is worked out in app.css, from the share of the page it was last given. -->
		<main
			class="vt-page beside-activity min-w-0 flex-1 xl:has-[.activity[data-docked=true]]:pr-(--activity-width) {shareClass(
				data.activityShare
			)}"
		>
			<div class={container}>{@render children()}</div>
		</main>
	</div>
{:else}
	<div class={container}>{@render children()}</div>
{/if}
