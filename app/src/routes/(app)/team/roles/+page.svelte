<script lang="ts">
	import { enhance } from '$app/forms';
	import { oneAtATime } from '../submit.svelte.ts';
	import { button, card, problemBox } from '../styles.ts';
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
		<section class="{card} space-y-3" aria-labelledby="role-{role.id}">
			<h2 id="role-{role.id}" class="text-[1.375rem]">
				{role.name}
				{#if role.builtIn}<span class="text-base font-normal text-mute">(built in)</span>{/if}
			</h2>
			<p class="text-sm text-mute">
				Held by {role.inUse} member, department or open invite{role.inUse === 1 ? '' : 's'}.
			</p>
			<RoleEditor {role} {form} {submit} busy={busy.pending} />
			{#if !role.builtIn}
				<form method="POST" action="?/delete" use:enhance={submit} class="space-y-3">
					<input type="hidden" name="role" value={role.id} />
					{#if form?.where === `delete:${role.id}` && form.problem}
						<p role="alert" class={problemBox}>{form.problem}</p>
					{/if}
					<button class={button} type="submit" disabled={busy.pending}>Delete {role.name}</button>
				</form>
			{/if}
		</section>
	{/each}

	<section class="{card} space-y-3" aria-labelledby="new-role">
		<h2 id="new-role" class="text-[1.375rem]">Make a new role</h2>
		<RoleEditor {form} {submit} busy={busy.pending} />
	</section>
</div>
