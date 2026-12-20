<script lang="ts">
	import { resolve } from '$app/paths';
	import { input, label, panelText, panelTitle, problemBox, solidLg } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	/**
	 * The team owner's full copy (ADR-0039): one signed file with the team's documents and its whole record,
	 * for keeping. A plain form that posts to its own address and answers with the file, so it works without script.
	 */
	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Team full copy · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-8">
	<section class="space-y-3" aria-labelledby="backup-title">
		<h2 id="backup-title" class={panelTitle}>A full copy of your team</h2>
		<p class={panelText}>
			One file with every document of the team, archived ones too, and the whole record of what was
			changed, by whom and why. Keep it somewhere safe: if the database is ever lost, whoever runs
			Kairan can put the team back from it.
		</p>
		<p class="text-sm leading-relaxed font-semibold">
			The file holds every member’s email address and the whole record. Keep it as carefully as you
			keep the site itself.
		</p>
	</section>

	<section class="grid gap-6 sm:grid-cols-2" aria-label="What the copy holds and leaves out">
		<div class="space-y-2">
			<h3 class={panelTitle}>What is in it</h3>
			<ul class="list-disc space-y-1 pl-5 text-sm leading-relaxed text-mute">
				<li>The team, its roles and departments, and its members, past and present.</li>
				<li>Every document, with its steps and who may see it.</li>
				<li>Every entry of the record, with its words.</li>
				<li>Changes waiting or settled, their steps and the answers given.</li>
				<li>What the clash checker found, and its combined versions and wording passes.</li>
				<li>Each check’s usage, and the team’s monthly limit for checks.</li>
			</ul>
		</div>
		<div class="space-y-2">
			<h3 class={panelTitle}>What is left out</h3>
			<ul class="list-disc space-y-1 pl-5 text-sm leading-relaxed text-mute">
				<li>Passwords, sessions, recovery codes and the links that let someone back in.</li>
				<li>Assistants’ keys, invite links, and the team’s own AI key.</li>
				<li>Anyone’s private drafts, notices and emails.</li>
				<li>The words people gave their assistants.</li>
				<li>
					Wording suggestions: each belongs to one person, and the record keeps only that one was
					made.
				</li>
			</ul>
		</div>
	</section>

	<section class="space-y-4" aria-labelledby="backup-make">
		<h3 id="backup-make" class={panelTitle}>Download it</h3>
		{#if !data.ready}
			<p class={problemBox}>
				A full copy is not switched on yet: this site has no TEAM_KEY_SECRET to sign it with. Ask
				whoever runs Kairan.
			</p>
		{:else}
			{#if data.refused}
				<p role="alert" class={problemBox}>{data.refused}</p>
			{/if}
			<form
				method="POST"
				action={resolve('/(app)/team/backup/copy')}
				class="max-w-md space-y-4"
				autocomplete="off"
			>
				<div>
					<label class={label} for="backup-password">Your password, to confirm</label>
					<input
						class={input}
						id="backup-password"
						name="password"
						type="password"
						autocomplete="current-password"
						required
					/>
				</div>
				<button class={solidLg} type="submit">Download the full copy</button>
			</form>
			<p class={panelText}>
				Each download is written in the record, with how much it held and never what. The file is
				signed, so it cannot be changed and restored. To put it back, whoever runs Kairan uses
				<code>pnpm restore</code>, into a database nobody uses yet: it is for a lost database, not
				for undoing a change.
			</p>
		{/if}
	</section>
</div>
