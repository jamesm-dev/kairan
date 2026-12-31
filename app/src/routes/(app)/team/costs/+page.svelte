<script lang="ts">
	import { enhance } from '$app/forms';
	import Moment from '#lib/ui/Moment.svelte';
	import {
		label,
		panelText,
		panelTitle,
		problemBox,
		savedBox,
		softInput,
		solid
	} from '#lib/ui/styles.ts';
	import { oneAtATime } from '../submit.svelte.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const { submit, ...busy } = oneAtATime();
	const dollars = (cents: number) => (cents / 100).toFixed(2);
	const month = (d: Date) =>
		d.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
</script>

<svelte:head>
	<title>Team costs · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-10">
	{#if data.limit}
		<p role="status" class={problemBox}>
			{#if data.limit === 'site'}
				Kairan's monthly limit for checks is reached. New checks wait, and run when the month turns
				(<Moment at={data.resumes} />) or whoever runs Kairan raises the limit.
			{:else if data.ceilingHolds}
				Kairan's limit for a team is reached. New checks wait, and run when the month turns (<Moment
					at={data.resumes}
				/>) or whoever runs Kairan raises that limit.
			{:else}
				This team's monthly limit for checks is reached. New checks wait, and run when the month
				turns (<Moment at={data.resumes} />) or you raise the limit.
			{/if}
		</p>
	{/if}

	{#each data.months as m (m.name)}
		<section class="space-y-3" aria-labelledby={`m-${m.name === 'This month' ? 'now' : 'last'}`}>
			<h2 id={`m-${m.name === 'This month' ? 'now' : 'last'}`} class={panelTitle}>
				{m.name}, {month(m.start)}
			</h2>
			{#if m.rows.length === 0}
				<p class={panelText}>No checks were run.</p>
			{:else}
				<!-- A table that scrolls sideways on a phone must be reachable by keyboard (axe: scrollable-region-focusable). -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="overflow-x-auto"
					role="region"
					aria-label="{m.name}, by payer and model"
					tabindex="0"
				>
					<table class="w-full text-left text-sm">
						<thead>
							<tr class="text-mute">
								<th scope="col" class="py-2 pr-4 font-medium">Paid by</th>
								<th scope="col" class="py-2 pr-4 font-medium">Model</th>
								<th scope="col" class="py-2 pr-4 text-right font-medium">Checks</th>
								<th scope="col" class="py-2 pr-4 text-right font-medium">Tokens in</th>
								<th scope="col" class="py-2 pr-4 text-right font-medium">Tokens out</th>
								<th scope="col" class="py-2 text-right font-medium">Estimate</th>
							</tr>
						</thead>
						<tbody>
							{#each m.rows as row (row.payer + row.model)}
								<tr class="border-t border-line">
									<td class="py-2 pr-4">
										{row.payer === 'kairan' ? "Kairan's key" : "The team's key"}
									</td>
									<td class="py-2 pr-4">
										{row.practice ? 'Practice checker' : row.model}
										{#if row.practice}<span class="text-mute">
												(practice, no money spent)
											</span>{/if}
									</td>
									<td class="py-2 pr-4 text-right">{row.entries}</td>
									<td class="py-2 pr-4 text-right">{row.tokensIn.toLocaleString('en-GB')}</td>
									<td class="py-2 pr-4 text-right">{row.tokensOut.toLocaleString('en-GB')}</td>
									<td class="py-2 text-right">{row.estimate}</td>
								</tr>
							{/each}
						</tbody>
						<tfoot>
							<tr class="border-t border-line font-semibold">
								<th scope="row" colspan="2" class="py-2 pr-4">All together</th>
								<td class="py-2 pr-4 text-right">{m.entries}</td>
								<td class="py-2 pr-4 text-right">{m.tokensIn.toLocaleString('en-GB')}</td>
								<td class="py-2 pr-4 text-right">{m.tokensOut.toLocaleString('en-GB')}</td>
								<td class="py-2 text-right">{m.estimate}</td>
							</tr>
						</tfoot>
					</table>
				</div>
			{/if}
		</section>
	{/each}
	<p class={panelText}>
		These are estimates from the words sent and received, at the price list in Kairan's code,
		counted by calendar month (UTC). They are not the AI company's bill. The practice checker spends
		no money; its row shows what the same checks would have cost on Claude.
	</p>

	<section class="space-y-4" aria-labelledby="cap-heading">
		<div class="space-y-1">
			<h2 id="cap-heading" class={panelTitle}>The team's monthly limit</h2>
			<p class={panelText}>
				When this month's estimate reaches the limit, new checks wait instead of running. Each
				change says so, and they run when the month turns or you raise the limit. Now: ${dollars(
					data.capCents
				)} a month.
			</p>
			{#if data.ownKey}
				<p class={panelText}>
					Your team's own AI key runs your checks, so only your team's limit applies. Kairan's limit
					for a team does not.
				</p>
			{:else}
				<p class={panelText}>
					Kairan's limit for a team: ${dollars(data.teamCeilingCents)} a month. While Kairan pays for
					your checks, your limit cannot go past it, so here it works at ${dollars(
						data.kairanCapCents
					)}. Whoever runs Kairan sets it.
				</p>
			{/if}
		</div>
		<form method="POST" action="?/cap" use:enhance={submit} class="flex flex-wrap items-end gap-3">
			<div>
				<label class={label} for="cap">Limit in dollars</label>
				<input
					class={softInput}
					id="cap"
					name="cap"
					inputmode="decimal"
					autocomplete="off"
					value={dollars(data.capCents)}
				/>
			</div>
			<button class={solid} type="submit" disabled={busy.pending}>Set the limit</button>
		</form>
		{#if form?.where === 'cap'}
			{#if form.problem}
				<p role="alert" class={problemBox}>{form.problem}</p>
			{:else if form.saved}
				<p role="status" class={savedBox}>Saved.</p>
			{/if}
		{/if}
	</section>
</div>
