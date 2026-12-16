<script lang="ts">
	import { enhance } from '$app/forms';
	import { panelText, panelTitle, paperBadge, softPanel } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../submit.svelte.ts';
	import RoleEditor from './RoleEditor.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const { submit, ...busy } = oneAtATime();
</script>

<svelte:head>
	<title>Team roles · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<p class="text-mute">
		A role is a set of things a person can do. Viewer, editor and approver come with every team.
	</p>

	{#each data.overview.roles as role (role.id)}
		<section class="{softPanel} space-y-6" aria-labelledby="role-{role.id}">
			<div class="space-y-1">
				<h2 id="role-{role.id}" class="{panelTitle} flex items-center gap-2">
					{role.name}
					{#if role.builtIn}<span class={paperBadge}>Built in</span>{/if}
				</h2>
				<p class={panelText}>
					Held by {role.inUse}
					{role.inUse === 1
						? 'member, department or open invite'
						: 'members, departments or open invites'}.
				</p>
			</div>
			<RoleEditor
				{role}
				{form}
				{submit}
				busy={busy.pending}
				deleteForm={role.builtIn ? null : `delete-${role.id}`}
			/>
			{#if !role.builtIn}
				<!-- The Delete button sits beside Save, inside the role's form; it submits this one. -->
				<form id="delete-{role.id}" method="POST" action="?/delete" use:enhance={submit} hidden>
					<input type="hidden" name="role" value={role.id} />
				</form>
			{/if}
		</section>
	{/each}

	<section class="space-y-6 pt-8" aria-labelledby="new-role">
		<div class="space-y-1">
			<h2 id="new-role" class={panelTitle}>Make a new role</h2>
			<p class={panelText}>Name it, then tick what it can do.</p>
		</div>
		<RoleEditor {form} {submit} busy={busy.pending} />
	</section>
</div>
