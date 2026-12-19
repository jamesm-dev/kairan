<script lang="ts">
	import { shareClass } from '#lib/activity.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Logo from '#lib/ui/Logo.svelte';
	import Sidebar from '#lib/ui/Sidebar.svelte';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// An open page hears that something is new and reads the list again, without a reload.
	// A boolean, so the listener is not opened again each time the layout's data is read again.
	const live = $derived(!!data.live);
	// Its code is loaded once the page is up, so it adds nothing to what a page needs first (the 80 KB budget).
	$effect(() => {
		if (!live) return;
		let stop: (() => void) | undefined;
		let gone = false;
		import('#lib/live/listen.ts').then(
			({ listenForNew }) => {
				if (!gone) stop = listenForNew(() => void invalidate('kairan:notices'));
			},
			// Without it the page still works: it shows what is new when it is next loaded.
			() => {}
		);
		return () => {
			gone = true;
			stop?.();
		};
	});

	const notices = $derived(data.notices);
	// The Dashboard shows the list itself, and an error page is no place for it.
	const bar = $derived(
		!!notices && notices.unread > 0 && !page.error && !page.url.pathname.startsWith('/dashboard')
	);
	// Always on the page, so a screen reader hears the words change when the count does.
	const announced = $derived(
		notices && notices.unread > 0
			? notices.unread === 1
				? '1 new notice'
				: `${notices.unread} new notices`
			: ''
	);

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

		<div class="sr-only" aria-live="polite" aria-atomic="true">{announced}</div>

		<Sidebar email={data.account.email} initial={data.sidebar} />

		<!-- A page with the activity panel docked beside it (ADR-0018) leaves it room from xl up. The
		     panel's width is worked out in app.css, from the share of the page it was last given. -->
		<main
			class="vt-page beside-activity min-w-0 flex-1 xl:has-[.activity[data-docked=true]]:pr-(--activity-width) {shareClass(
				data.activityShare
			)}"
		>
			<div class={container}>
				{#if bar && notices}
					<p class="mb-8 text-sm">
						<a
							class="inline-flex min-h-11 items-center rounded-lg bg-soft px-3 py-2 hover:bg-hi"
							href={resolve('/(app)/dashboard')}
						>
							<span class="font-semibold">
								{notices.unread === 1 ? '1 new notice' : `${notices.unread} new notices`}
							</span>
							{#if notices.newest}
								<span class="ml-2 text-mute">
									{notices.newest.line} · {notices.newest.documentTitle}
								</span>
							{/if}
						</a>
					</p>
				{/if}
				{@render children()}
			</div>
		</main>
	</div>
{:else}
	<div class={container}>{@render children()}</div>
{/if}
