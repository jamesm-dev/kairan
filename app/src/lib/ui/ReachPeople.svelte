<script lang="ts">
	import type { ReachPerson } from '#lib/access/reach.ts';
	import { PERMISSION_VERBS } from '#lib/permissions.ts';
	import Avatar from '#lib/ui/Avatar.svelte';

	/**
	 * Everyone who can see a document, in the "Who can see this" drawer: each with where their access
	 * comes from and what they can do. The same list on a document and on a new one before it exists.
	 */
	let { people, empty = '' }: { people: ReachPerson[]; empty?: string } = $props();

	const verbs = (permissions: (keyof typeof PERMISSION_VERBS)[]) =>
		'Can ' + permissions.map((p) => PERMISSION_VERBS[p].toLocaleLowerCase('en')).join(', ');
</script>

<h3 class="px-6 pt-7 pb-3 font-sans text-sm font-semibold text-mute">People · {people.length}</h3>
{#if people.length === 0 && empty}
	<p class="px-6 text-sm text-mute">{empty}</p>
{:else}
	<ul role="list" aria-label="People who can see this" class="space-y-1 px-4">
		{#each people as person (person.accountId)}
			<li class="flex items-center gap-3.5 rounded-lg px-2 py-2.5">
				<Avatar name={person.name} />
				<span class="min-w-0 flex-1">
					<span class="block truncate text-sm font-medium">
						{person.name}{#if person.you}&nbsp;<span class="font-normal text-mute">
								(you)
							</span>{/if}
					</span>
					<span class="block truncate text-xs text-mute">via {person.via.join(', ')}</span>
				</span>
				<span class="flex-none text-xs text-mute">{verbs(person.permissions)}</span>
			</li>
		{/each}
	</ul>
{/if}
