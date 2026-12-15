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

<div class="space-y-8">
	<!-- Held still between the tabs: only the tab's own content fades in (vt-team in app.css). -->
	<div class="vt-team space-y-6">
		<div class="space-y-1">
			<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Team</h1>
			<p class="text-mute">{data.overview.name}</p>
		</div>

		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<nav aria-label="Team" class="flex gap-6 border-b border-line">
			{#each tabs as tab (tab.href)}
				<!-- each href comes from resolve() above -->
				<a
					href={tab.href}
					aria-current={tab.current ? 'page' : undefined}
					class="-mb-px inline-flex min-h-11 flex-none items-center border-b-2 border-transparent text-[0.9375rem] font-semibold text-mute transition-colors duration-150 hover:text-ink aria-[current=page]:border-accent aria-[current=page]:text-ink"
				>
					{tab.label}
				</a>
			{/each}
		</nav>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</div>

	{@render children()}
</div>
