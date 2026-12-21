<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ONE_YEAR, SIDEBAR_COOKIE, type SidebarState } from '#lib/sidebar.ts';
	import Icon, { type IconName } from '#lib/ui/Icon.svelte';
	import Logo from '#lib/ui/Logo.svelte';
	import Wordmark from '#lib/ui/Wordmark.svelte';

	let { email, initial }: { email: string; initial: SidebarState } = $props();

	// The server drew the saved width; from here the toggle owns it.
	// svelte-ignore state_referenced_locally
	let collapsed = $state(initial === 'collapsed');
	let panel: HTMLElement | undefined = $state();

	const path = $derived(page.url.pathname);
	const at = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
	const items: { href: string; label: string; icon: IconName; active: boolean }[] = $derived([
		{
			href: resolve('/(app)/dashboard'),
			label: 'Dashboard',
			icon: 'home',
			active: at('/dashboard')
		},
		{
			href: resolve('/(app)/documents'),
			label: 'Documents',
			icon: 'document',
			active: at('/documents')
		},
		...((page.data.member as { isOwner: boolean } | null)?.isOwner
			? [
					{
						href: resolve('/(app)/team'),
						label: 'Team',
						icon: 'people' as const,
						active: at('/team')
					}
				]
			: []),
		...((page.data.siteAdmin as boolean | undefined)
			? [
					{
						href: resolve('/(app)/admin/requests'),
						label: 'Access requests',
						icon: 'key' as const,
						active: at('/admin/requests')
					}
				]
			: []),
		{ href: resolve('/(app)/account'), label: 'Account', icon: 'person', active: at('/account') }
	]);

	// Where a person without script lands after the toggle: the page they are on.
	const back = $derived(page.url.pathname + page.url.search);

	/** With script the toggle acts at once and keeps the choice; without it, the form does the same. */
	function toggle(event: SubmitEvent) {
		event.preventDefault();
		collapsed = !collapsed;
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? 'collapsed' : 'expanded'}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
	}

	// On a phone the navigation is a panel. Taking one of its links closes it at once: that is what the
	// person did, whenever the next page arrives. A page that arrives for another reason (a late reply,
	// a click that landed after the menu opened) must not shut a menu somebody has just opened.
	// Going back is the one navigation the panel did not cause.
	const close = () => panel?.hidePopover();
	afterNavigate(({ type }) => {
		if (type === 'popstate' && panel?.matches(':popover-open')) panel.hidePopover();
	});

	// A phone turned sideways, or a window widened, past the width where the sidebar becomes a column:
	// a menu left open would keep its dark backdrop over a page with no Menu button to close it.
	$effect(() => {
		const wide = matchMedia('(min-width: 48rem)');
		const shut = () => {
			if (wide.matches && panel?.matches(':popover-open')) panel.hidePopover();
		};
		wide.addEventListener('change', shut);
		return () => wide.removeEventListener('change', shut);
	});

	const row =
		'group relative flex min-h-11 w-full items-center rounded-lg px-3 text-left transition-colors duration-150 hover:bg-soft';
	const active =
		'aria-[current=page]:bg-soft aria-[current=page]:font-semibold aria-[current=page]:shadow-[inset_3px_0_0_var(--color-accent)]';
	// A label shrinks to nothing, not out of the page: it is still the link's name when icons are all you see.
	const label = $derived(
		`overflow-hidden whitespace-nowrap transition-[max-width,opacity] duration-300 ease-smooth ${
			collapsed ? 'max-w-40 md:max-w-0 md:opacity-0' : 'max-w-40'
		}`
	);
	const tip =
		'pointer-events-none invisible absolute top-1/2 left-full z-30 ml-3 hidden -translate-y-1/2 rounded-md bg-ink px-2 py-1 text-xs font-semibold whitespace-nowrap text-paper opacity-0 transition-[opacity,visibility] duration-150 group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100 md:block';
</script>

{#snippet content(icon: IconName, text: string)}
	<Icon name={icon} />
	<span class={label}><span class="block pl-3">{text}</span></span>
	{#if collapsed}<span class={tip} aria-hidden="true">{text}</span>{/if}
{/snippet}

<aside
	id="app-sidebar"
	popover="auto"
	bind:this={panel}
	class="side vt-sidebar"
	data-collapsed={collapsed}
	aria-label="Sidebar"
>
	<a class="{row} text-[1.0625rem]" href={resolve('/(app)/dashboard')} onclick={close}>
		<span class="size-6 flex-none"><Logo /></span>
		<span class={label}><span class="block pl-3"><Wordmark /></span></span>
		{#if collapsed}<span class={tip} aria-hidden="true">Kairan</span>{/if}
	</a>

	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<nav aria-label="Main" class="mt-6 flex flex-col gap-1">
		{#each items as item (item.href)}
			<!-- each href comes from resolve() above -->
			<a
				class="{row} {active}"
				href={item.href}
				onclick={close}
				aria-current={item.active ? 'page' : undefined}
			>
				{@render content(item.icon, item.label)}
			</a>
		{/each}
	</nav>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->

	<div class="mt-auto flex flex-col gap-1 pt-6">
		<div
			class="overflow-hidden transition-[max-height,opacity] duration-300 ease-smooth {collapsed
				? 'max-h-10 md:max-h-0 md:opacity-0'
				: 'max-h-10'}"
		>
			<p class="truncate px-3 py-1 text-sm text-mute" title={email}>{email}</p>
		</div>
		<form method="POST" action={resolve('/signout')}>
			<button class={row} type="submit">{@render content('sign-out', 'Sign out')}</button>
		</form>
		<form method="POST" action={resolve('/sidebar')} onsubmit={toggle} class="hidden md:block">
			<input type="hidden" name="back" value={back} />
			<input type="hidden" name="to" value={collapsed ? 'expanded' : 'collapsed'} />
			<button class={row} type="submit" aria-expanded={!collapsed} aria-controls="app-sidebar">
				{@render content(
					collapsed ? 'chevron-right' : 'chevron-left',
					collapsed ? 'Expand sidebar' : 'Collapse sidebar'
				)}
			</button>
		</form>
	</div>
</aside>
