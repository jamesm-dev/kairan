<script lang="ts">
	import { enhance } from '$app/forms';
	import {
		input,
		label,
		panel,
		panelHead,
		panelText,
		panelTitle,
		problemBox,
		savedBox,
		solid
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../submit.svelte.ts';
	import DepartmentCard from './DepartmentCard.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const team = $derived(data.overview);
	const { submit, ...busy } = oneAtATime();
</script>

<svelte:head>
	<title>Team departments · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-8">
	<section class={panel} aria-labelledby="new-dep">
		<div class={panelHead}>
			<div class="space-y-1">
				<h2 id="new-dep" class={panelTitle}>Make a department</h2>
				<p class={panelText}>
					A department groups people. Everyone in it gets the department's role on the documents
					placed in it.
				</p>
			</div>
		</div>
		<form
			method="POST"
			action="?/create"
			use:enhance={submit}
			class="grid gap-4 px-5 pb-6 sm:grid-cols-[1fr_12rem_auto] sm:items-end sm:px-7"
		>
			<div>
				<label class={label} for="new-dep-name">Name</label>
				<input class={input} id="new-dep-name" name="name" autocomplete="off" />
			</div>
			<div>
				<label class={label} for="new-dep-role">Role</label>
				<select class={input} id="new-dep-role" name="role">
					{#each team.roles as role (role.id)}
						<option value={role.id} selected={role.id === team.roles[0]?.id}>{role.name}</option>
					{/each}
				</select>
			</div>
			<button class={solid} type="submit" disabled={busy.pending}>Create department</button>
			{#if form?.where === 'create'}
				<div class="sm:col-span-3">
					{#if form.problem}
						<p role="alert" class={problemBox}>{form.problem}</p>
					{:else if form.saved}
						<p role="status" class={savedBox}>Saved.</p>
					{/if}
				</div>
			{/if}
		</form>
	</section>

	{#each team.departments as department (department.id)}
		<DepartmentCard
			{department}
			members={team.members}
			roles={team.roles}
			{form}
			{submit}
			busy={busy.pending}
		/>
	{:else}
		<p class="text-center text-sm text-mute">No departments yet.</p>
	{/each}
</div>
