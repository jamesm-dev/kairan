<script lang="ts">
	import { input, solid, soft } from '#lib/ui/styles.ts';
	import type { PageProps } from './$types';

	/**
	 * Development only: the emails this computer would have sent, newest first, with the buttons that run the
	 * email job and move its clock. The same sweep that the schedule runs; nothing leaves the computer.
	 */
	let { data, form }: PageProps = $props();
	const done = $derived(form && 'done' in form ? form.done : null);
	const problem = $derived(form && 'problem' in form ? form.problem : null);
</script>

<svelte:head>
	<title>Outbox · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="mx-auto max-w-3xl space-y-8 px-5 py-10">
	<div>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Outbox</h1>
		<p class="mt-3 text-mute">
			The emails this computer would have sent. Nothing leaves it. The job runs every minute by
			itself.
		</p>
	</div>

	<section class="space-y-4 rounded-2xl bg-soft p-6" aria-labelledby="run-heading">
		<h2 id="run-heading" class="font-sans text-base font-semibold">Run the email job</h2>
		<form method="POST" action="?/run">
			<input type="hidden" name="minutes" value="0" />
			<button class={solid} type="submit">Run the email job now</button>
		</form>
		<form method="POST" action="?/run" class="flex flex-wrap items-end gap-3">
			<label class="space-y-1.5 text-sm">
				<span class="block">As if this many minutes later</span>
				<input class={input} name="minutes" inputmode="numeric" value="16" />
			</label>
			<button class={soft} type="submit">Run it as if later</button>
		</form>
		{#if problem}
			<p class="rounded-lg bg-red/10 px-3 py-2 text-sm text-red" role="alert">{problem}</p>
		{/if}
		{#if done}
			<p class="rounded-lg bg-hi px-3 py-2 text-sm" role="status">
				Ran {done.minutesLater === 0 ? 'now' : `as if ${done.minutesLater} minutes later`}:
				{done.sent} email{done.sent === 1 ? '' : 's'} written{done.failed
					? `, ${done.failed} failed`
					: ''}.
			</p>
		{/if}
	</section>

	<section aria-labelledby="mail-heading" class="space-y-4">
		<h2 id="mail-heading" class="font-sans text-base font-semibold">
			{data.emails.length} email{data.emails.length === 1 ? '' : 's'}, newest first
		</h2>
		{#each data.emails as mail (mail.id)}
			<article class="space-y-2 rounded-2xl border border-line p-5" data-email>
				<p class="text-sm text-mute">To <span data-to>{mail.toAddress}</span> · {mail.createdAt}</p>
				<h3 class="font-sans font-semibold">{mail.subject}</h3>
				<pre class="font-sans text-sm leading-relaxed whitespace-pre-wrap">{mail.body}</pre>
				<!-- The link is the one the email carries: a path on a computer, never resolved by the router. -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a class="inline-flex min-h-11 items-center underline" href={mail.link}>
					Open the document
				</a>
			</article>
		{:else}
			<p class="text-mute">Nothing has been written yet.</p>
		{/each}
	</section>
</main>
