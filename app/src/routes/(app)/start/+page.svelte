<script lang="ts">
	import { enhance } from '$app/forms';
	import { oneAtATime } from '../team/submit.svelte.ts';
	import { card, input, problemBox, solid } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
	const { submit, ...busy } = oneAtATime();
</script>

<svelte:head>
	<title>Start your team · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Start your team</h1>

	<section class="{card} space-y-3" aria-labelledby="new-team">
		<h2 id="new-team" class="text-[1.375rem]">Name your team</h2>
		<form method="POST" use:enhance={submit} class="space-y-3">
			{#if form?.problem}<p role="alert" class={problemBox}>{form.problem}</p>{/if}
			<div>
				<label for="team-name">Team name</label>
				<input class={input} id="team-name" name="name" autocomplete="off" />
			</div>
			<button class={solid} type="submit" disabled={busy.pending}>Start your team</button>
		</form>
	</section>

	<p class="text-mute">To join someone else's team instead, open the invite link they sent you.</p>
</div>
