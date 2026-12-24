<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatMoment, zoneOf } from '#lib/time-zone.ts';
	import { button, card, input, problemBox, solid } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const zone = $derived(zoneOf(data.timeZone));
	const { submit, ...busy } = oneAtATime();
</script>

<svelte:head>
	<title>Access requests · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-6">
	<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Access requests</h1>

	{#if form && 'problem' in form && form.problem}
		<p role="alert" class={problemBox}>{form.problem}</p>
	{/if}

	{#if form && 'shown' in form && form.shown}
		<section class="{card} space-y-3" aria-labelledby="link-heading">
			<h2 id="link-heading" class="text-[1.375rem]">Link for {form.shown.email}</h2>
			<p>
				This is the only time the link is shown. It works once, for {form.shown.email}, until
				{formatMoment(new Date(form.shown.expiresAt), zone)}.
			</p>
			<p class="text-mute" role="status">
				{#if form.shown.mailed === 'sent'}
					It was sent to that address by email as well.
				{:else if form.shown.mailed === 'failed'}
					The email could not be sent. Send them the link yourself.
				{:else}
					No email was sent (no email service is set up). Send them the link yourself.
				{/if}
			</p>
			<div>
				<label for="approval-link">Link to copy</label>
				<input class={input} id="approval-link" readonly value={form.shown.link} />
			</div>
		</section>
	{/if}

	<section class="{card} space-y-4" aria-labelledby="waiting-heading">
		<h2 id="waiting-heading" class="text-[1.375rem]">Waiting</h2>
		{#if data.waiting.length === 0}
			<p class="text-mute">No one is waiting.</p>
		{:else}
			<ul role="list" class="divide-y divide-line">
				{#each data.waiting as request (request.id)}
					<li class="space-y-2 py-4 first:pt-0">
						<p>
							<b class="font-semibold">{request.email}</b>, {request.role}, for the team
							<b class="font-semibold">{request.teamName}</b>
						</p>
						<p class="text-sm text-mute">
							Asked {formatMoment(request.askedAt, zone)}.
							{#if request.changedAt}Changed {formatMoment(request.changedAt, zone)}.{/if}
						</p>
						{#if request.earlierDeclineAt}
							<p class="text-sm text-mute">
								An earlier request from this address was declined on {formatMoment(
									request.earlierDeclineAt,
									zone
								)}.
							</p>
						{/if}
						<div class="flex flex-wrap gap-3">
							<form method="POST" action="?/approve" use:enhance={submit}>
								<input type="hidden" name="id" value={request.id} />
								<!-- What is approved is what was read here. -->
								<input type="hidden" name="role" value={request.role} />
								<input type="hidden" name="teamName" value={request.teamName} />
								<button class={solid} type="submit" disabled={busy.pending}>
									Approve <span class="sr-only">{request.email}</span>
								</button>
							</form>
							<form method="POST" action="?/decline" use:enhance={submit}>
								<input type="hidden" name="id" value={request.id} />
								<button class={button} type="submit" disabled={busy.pending}>
									Decline <span class="sr-only">{request.email}</span>
								</button>
							</form>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="{card} space-y-4" aria-labelledby="approved-heading">
		<h2 id="approved-heading" class="text-[1.375rem]">Approved, link not used yet</h2>
		{#if data.approved.length === 0}
			<p class="text-mute">None.</p>
		{:else}
			<ul role="list" class="divide-y divide-line">
				{#each data.approved as request (request.id)}
					<li class="space-y-2 py-4 first:pt-0">
						<p>
							<b class="font-semibold">{request.email}</b>, for the team
							<b class="font-semibold">{request.teamName}</b>
						</p>
						<p class="text-sm text-mute">
							{request.expired ? 'The link ran out on' : 'The link is open until'}
							{formatMoment(request.linkExpiresAt, zone)}.
						</p>
						<form method="POST" action="?/newLink" use:enhance={submit}>
							<input type="hidden" name="id" value={request.id} />
							<button class={button} type="submit" disabled={busy.pending}>
								Make a new link <span class="sr-only">for {request.email}</span>
							</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>
