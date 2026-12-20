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
		},
		{
			href: resolve('/(app)/team/backup'),
			label: 'Full copy',
			current: path.startsWith('/team/backup')
		},
		{ href: resolve('/(app)/team/costs'), label: 'Costs', current: path.startsWith('/team/costs') }
	]);
</script>

<div class="space-y-10">
	<!-- Held still between the tabs: only the tab's own content fades in (vt-team in app.css). -->
	<div class="vt-team space-y-8">
		<div>
			<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Team</h1>
			<p class="mt-3 text-mute">{data.overview.name}</p>
		</div>

		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<nav aria-label="Team" class="flex flex-wrap gap-1.5">
			{#each tabs as tab (tab.href)}
				<!-- each href comes from resolve() above -->
				<a
					href={tab.href}
					aria-current={tab.current ? 'page' : undefined}
					class="inline-flex min-h-11 flex-none items-center rounded-full px-4 text-[0.9375rem] font-semibold text-mute transition-colors duration-150 hover:bg-soft hover:text-ink aria-[current=page]:bg-soft aria-[current=page]:text-ink"
				>
					{tab.label}
				</a>
			{/each}
		</nav>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</div>

	{@render children()}
</div>
