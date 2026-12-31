<script lang="ts">
	import Icon from '#lib/ui/Icon.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import type { NoticeGroup } from './groups.ts';

	/**
	 * Notices, one row a document: its title, the newest notice and how many more there are. A row is a form
	 * with one button, so it works without script: opening it marks every notice in it read, for this person
	 * only, and goes where the newest one leads. `label` names the list for a screen reader.
	 */
	let { groups, label, action }: { groups: NoticeGroup[]; label: string; action: string } =
		$props();
</script>

<ul role="list" aria-label={label} class="space-y-1">
	{#each groups as group (group.documentId)}
		{@const more = group.count - 1}
		<li>
			<form method="POST" {action} class="-mx-3 sm:-mx-4">
				<input type="hidden" name="notice" value={group.latest.id} />
				{#each group.ids.slice(1) as id (id)}
					<input type="hidden" name="also" value={id} />
				{/each}
				<button
					type="submit"
					class="group flex min-h-11 w-full items-center gap-4 rounded-2xl px-3 py-3.5 text-left transition-colors duration-150 hover:bg-soft sm:px-4"
				>
					<span
						aria-hidden="true"
						class="relative inline-flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-mute transition-colors duration-150 group-hover:bg-panel [&_svg]:size-5"
					>
						<Icon name="document" />
						{#if group.count > 1}
							<span
								class="absolute -top-1.5 -right-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums ring-2 ring-paper {group.unread >
								0
									? 'bg-mint text-black'
									: 'bg-ink text-paper'}"
							>
								{group.count > 99 ? '99+' : group.count}
							</span>
						{/if}
					</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[1.0625rem] font-semibold">
							{#if group.unread > 0}<span
									class="mr-2 rounded-md bg-ink px-1.5 py-0.5 text-xs text-paper"
								>
									New
								</span><span class="sr-only">, </span>{/if}{group.documentTitle}
						</span>
						<span class="mt-0.5 block text-sm leading-relaxed text-mute">
							{group.latest.line}, <Moment at={group.latest.at} />{#if more > 0}
								· {more === 1 ? '1 more' : `${more} more`}{/if}
						</span>
						{#if group.latest.why}
							<span class="mt-1 block truncate text-sm leading-relaxed">
								{group.latest.why.from} said: “{group.latest.why.words}”
							</span>
						{/if}
					</span>
					<span
						aria-hidden="true"
						class="flex-none text-mute transition-transform duration-150 group-hover:translate-x-0.5 [&_svg]:size-4"
					>
						<Icon name="chevron-right" />
					</span>
				</button>
			</form>
		</li>
	{/each}
</ul>
