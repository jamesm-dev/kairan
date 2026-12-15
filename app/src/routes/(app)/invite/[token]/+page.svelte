<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import { button, card, problemBox, solid } from '../../team/styles.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const { submit, ...busy } = oneAtATime();
</script>

<svelte:head>
	<title>Team invite · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Team invite</h1>

	<section class="{card} space-y-3" aria-label="Invite">
		{#if !data.invite}
			<p>
				This invite link does not match any invite. Check you copied all of it, or ask for a new
				one.
			</p>
		{:else if data.invite.status === 'expired'}
			<p>This invite to {data.invite.teamName} has expired. Ask for a new link.</p>
		{:else if data.invite.status === 'withdrawn'}
			<p>This invite to {data.invite.teamName} was withdrawn. Ask for a new link.</p>
		{:else if data.inTeam}
			<p>You already belong to a team, so you cannot join {data.invite.teamName}.</p>
			<p>
				<a class={button} href={resolve('/(app)/dashboard')}>Go to the dashboard</a>
			</p>
		{:else}
			<p>
				You are invited to join <b class="font-semibold">{data.invite.teamName}</b> as
				<b class="font-semibold">{data.invite.roleName}</b>.
			</p>
			<form method="POST" action="?/join" use:enhance={submit} class="space-y-3">
				{#if form?.problem}<p role="alert" class={problemBox}>{form.problem}</p>{/if}
				<button class={solid} type="submit" disabled={busy.pending}>
					Join {data.invite.teamName}
				</button>
			</form>
		{/if}
	</section>
</div>
