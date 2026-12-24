<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Activity } from '#lib/server/notices/activity.ts';

	/**
	 * How much the team did on the person's documents each day of the last two weeks, as bars, today last.
	 * One series, so no legend: the caption names it. Under a pointer, a bar says its day, its count and the
	 * documents worked on; under the chart, for every screen and a phone without a pointer, the documents
	 * most worked on, as links. A screen reader is offered the days as a list. Drawn on the server, so it
	 * shows without script.
	 */
	let { activity }: { activity: Activity } = $props();
	const days = $derived(activity.days);

	// The security policy allows no inline style, so a bar's height is one of these classes: a twentieth
	// of the busiest day at a time, and never less than one, so a day with anything shows a bar.
	const HEIGHTS = [
		'h-[5%]',
		'h-[10%]',
		'h-[15%]',
		'h-[20%]',
		'h-[25%]',
		'h-[30%]',
		'h-[35%]',
		'h-[40%]',
		'h-[45%]',
		'h-[50%]',
		'h-[55%]',
		'h-[60%]',
		'h-[65%]',
		'h-[70%]',
		'h-[75%]',
		'h-[80%]',
		'h-[85%]',
		'h-[90%]',
		'h-[95%]',
		'h-full'
	];

	// The days are already the reader's own dates: written in UTC, they keep the date they name.
	const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
	const longDate = new Intl.DateTimeFormat('en-GB', {
		weekday: 'short',
		day: 'numeric',
		month: 'short',
		timeZone: 'UTC'
	});
	// "Fri 11 Dec" in every browser: newer date data puts a comma after the day's name (WebKit on Linux does).
	const long = { format: (date: Date) => longDate.format(date).replace(',', '') };
	const short = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		timeZone: 'UTC'
	});
	const initial = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow', timeZone: 'UTC' });

	const total = $derived(days.reduce((sum, d) => sum + d.count, 0));
	const most = $derived(Math.max(0, ...days.map((d) => d.count)));
	// The busiest day, the latest of any tie: the one bar that carries its number.
	const peak = $derived(most > 0 ? days.findLastIndex((d) => d.count === most) : -1);
	const height = (n: number) =>
		HEIGHTS[Math.min(HEIGHTS.length, Math.max(1, Math.round((n / most) * HEIGHTS.length))) - 1];
	const updates = (n: number) =>
		n === 0 ? 'No updates' : `${n} ${n === 1 ? 'update' : 'updates'}`;
	// For a screen reader: "A, B and 2 more".
	const named = (titles: string[], more: number) => {
		const all = more > 0 ? [...titles, `${more} more`] : titles;
		return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
	};
</script>

<figure class="space-y-4">
	<figcaption class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
		<span class="font-display text-4xl leading-none font-semibold tabular-nums">{total}</span>
		<span class="text-sm text-mute">
			{total === 1 ? 'update' : 'updates'} on your team’s documents in the last 14 days
		</span>
	</figcaption>

	<!-- What the bars show is in the list after them, for a screen reader. -->
	<div aria-hidden="true">
		<ol role="list" class="flex h-32 items-end gap-1 border-b border-line pt-5">
			{#each days as d, i (d.day)}
				<li class="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
					{#if d.count > 0}
						<!-- The bar's own column, so the number above the busiest day sits on top of it. -->
						<span class="flex w-full flex-col items-center justify-end {height(d.count)}">
							{#if i === peak}
								<span class="-mt-5 mb-1 text-xs leading-4 font-semibold tabular-nums">
									{d.count}
								</span>
							{/if}
							<span
								class="block w-[62%] max-w-6 flex-1 rounded-t-[4px] border border-b-0 border-black bg-mint transition-[filter] duration-150 group-hover:brightness-95"
							></span>
						</span>
					{:else}
						<span class="block h-0.5 w-[62%] max-w-6 rounded-full bg-line"></span>
					{/if}
					<!-- Under a pointer: the day, its count and the documents worked on. It opens toward the middle,
					     so it never runs off the side. -->
					<span
						class="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-56 rounded-lg bg-ink px-3 py-2 text-xs text-paper opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100 motion-reduce:transition-none {i <
						days.length / 2
							? 'left-0'
							: 'right-0'}"
					>
						<span class="block font-semibold">{long.format(asDate(d.day))}</span>
						<span class="block text-paper/75">{updates(d.count)}</span>
						{#if d.documents.length > 0}
							<span class="mt-1.5 block space-y-0.5 border-t border-paper/20 pt-1.5">
								{#each d.documents as title, j (j)}
									<span class="block truncate">{title}</span>
								{/each}
								{#if d.more > 0}
									<span class="block text-paper/75">and {d.more} more</span>
								{/if}
							</span>
						{/if}
					</span>
				</li>
			{/each}
		</ol>
		<ol role="list" class="mt-1.5 flex gap-1 text-[0.6875rem] text-mute">
			{#each days as d, i (d.day)}
				<li
					class="min-w-0 flex-1 text-center {i === days.length - 1 ? 'font-semibold text-ink' : ''}"
				>
					{initial.format(asDate(d.day))}
				</li>
			{/each}
		</ol>
		<p class="mt-1 flex justify-between text-xs text-mute">
			<span>{days[0] ? short.format(asDate(days[0].day)) : ''}</span>
			<span>Today</span>
		</p>
	</div>

	<ol role="list" class="sr-only" aria-label="Each day, the oldest first">
		{#each days as d (d.day)}
			<li>
				{long.format(asDate(d.day))}: {updates(d.count)}{d.count > 0
					? `, on ${named(d.documents, d.more)}`
					: ''}.
			</li>
		{/each}
	</ol>

	{#if activity.busiest.length > 0}
		<div>
			<h3 id="busiest-heading" class="text-xs font-medium text-mute">Most worked on</h3>
			<ul role="list" aria-labelledby="busiest-heading" class="mt-2 flex flex-wrap gap-2">
				{#each activity.busiest as doc (doc.id)}
					<li class="min-w-0">
						<a
							href={resolve('/(app)/documents/[id]', { id: doc.id })}
							class="inline-flex min-h-9 max-w-full items-center gap-2 rounded-full border border-line bg-panel px-3 text-sm transition-colors duration-150 hover:border-ink/30"
						>
							<span class="truncate">{doc.title}</span>
							<span class="flex-none text-xs text-mute tabular-nums">
								{updates(doc.count).toLowerCase()}
							</span>
						</a>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</figure>
