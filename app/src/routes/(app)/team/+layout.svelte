<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	const path = $derived(page.url.pathname);
	const tabs = $derived([
		{ href: resolve('/(app)/team'), label: 'Members', current: path === '/team' },
		{ href: resolve('/(app)/team/roles'), label: 'Roles', current: path.startsWith('/team/roles') },
		{
			href: resolve('/(app)/team/departments'),
			label: 'Departments',
			current: path.startsWith('/team/departments')
		}
	]);
</script>

<div class="space-y-6">
	<div class="space-y-2">
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Team</h1>
		<p class="text-mute">{data.overview.name}</p>
	</div>

	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<nav aria-label="Team" class="flex flex-wrap gap-2">
		{#each tabs as tab (tab.href)}
			<!-- each href comes from resolve() above -->
			<a
				href={tab.href}
				aria-current={tab.current ? 'page' : undefined}
				class="inline-flex min-h-11 items-center rounded-[10px] border-2 border-ink px-4 font-semibold transition-colors duration-150 hover:bg-soft aria-[current=page]:bg-ink aria-[current=page]:text-paper"
			>
				{tab.label}
			</a>
		{/each}
	</nav>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->

	{@render children()}
</div>
