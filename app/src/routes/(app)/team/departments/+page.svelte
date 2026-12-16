<script lang="ts">
	import { enhance } from '$app/forms';
	import SoftSelect from '#lib/ui/SoftSelect.svelte';
	import {
		label,
		panelText,
		panelTitle,
		problemBox,
		savedBox,
		softInput,
		softPanel,
		solid
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../submit.svelte.ts';
	import DepartmentCard from './DepartmentCard.svelte';
	import GateSwitch from './GateSwitch.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const team = $derived(data.overview);
	// A document in several departments needs approval when any of them asks for it.
	const gatedElsewhere = (id: string) => {
		const covered = team.departments
			.filter((d) => d.gated && d.id !== id)
			.flatMap((d) => d.documents.map((doc) => doc.id));
		return team.departments
			.find((d) => d.id === id)!
			.documents.filter((doc) => covered.includes(doc.id)).length;
	};
	const { submit, ...busy } = oneAtATime();
</script>

<svelte:head>
	<title>Team departments · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<section class="space-y-5 pb-8" aria-labelledby="new-dep">
		<div class="space-y-1">
			<h2 id="new-dep" class={panelTitle}>Make a department</h2>
			<p class={panelText}>
				A department groups people. Everyone in it gets the department's role on the documents
				placed in it.
			</p>
		</div>
		<form
			method="POST"
			action="?/create"
			use:enhance={submit}
			class="grid gap-4 sm:grid-cols-[1fr_12rem_auto] sm:items-end sm:gap-3"
		>
			<div>
				<label class={label} for="new-dep-name">Name</label>
				<input class={softInput} id="new-dep-name" name="name" autocomplete="off" />
			</div>
			<div>
				<label class={label} for="new-dep-role">Role</label>
				<SoftSelect id="new-dep-role" name="role">
					{#each team.roles as role (role.id)}
						<option value={role.id} selected={role.id === team.roles[0]?.id}>{role.name}</option>
					{/each}
				</SoftSelect>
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
			gatedElsewhere={gatedElsewhere(department.id)}
			members={team.members}
			roles={team.roles}
			{form}
			{submit}
			busy={busy.pending}
		/>
	{:else}
		<p class="text-sm text-mute">No departments yet.</p>
	{/each}

	<section class="{softPanel} space-y-5" aria-labelledby="open-docs">
		<div>
			<h2 id="open-docs" class={panelTitle}>Documents open to the whole team</h2>
			<p class={panelText}>The ones in no department. Everyone has their team role on them.</p>
		</div>
		<GateSwitch
			id="gate-open"
			department={null}
			on={team.gated}
			holders={team.members.map((member) => member.roleId)}
			roles={team.roles}
			{form}
			{submit}
			busy={busy.pending}
		/>
	</section>
</div>
