<script module lang="ts">
	/**
	 * Up to two letters for a name: "viewer@kairan.test" → "V", "anna.lee@x.com" → "AL",
	 * "Member 3" → "M3", "Human Resources" → "HR". Never empty.
	 */
	export function initialsOf(name: string): string {
		const local = name.includes('@') ? name.slice(0, name.indexOf('@')) : name;
		const words = local.split(/[\s._+-]+/).filter(Boolean);
		const first = (word: string) => Array.from(word)[0] ?? '';
		const letters = words.length > 1 ? first(words[0]!) + first(words[1]!) : first(words[0] ?? '');
		return letters.toLocaleUpperCase('en') || '?';
	}
</script>

<script lang="ts">
	import Icon from './Icon.svelte';

	/**
	 * A small badge for whoever can see something: round with initials for a person, square for a
	 * department, square with the people icon for the whole team. Decoration: the name is said beside it,
	 * or in the label of what holds it (and, in the document bar, on a hover card). `stacked` gives it a ring the colour of the page, to sit over the
	 * one before it.
	 */
	let {
		name,
		kind = 'person',
		size = 'md',
		stacked = false
	}: {
		name: string;
		kind?: 'person' | 'department' | 'team';
		size?: 'sm' | 'md' | 'lg';
		stacked?: boolean;
	} = $props();

	const sizes = { sm: 'size-7 text-[0.6875rem]', md: 'size-8 text-xs', lg: 'size-11 text-sm' };
	const kinds = {
		person: 'bg-hi text-ink',
		department: 'bg-ink text-paper',
		team: 'bg-ink text-paper [&_svg]:size-4'
	};
	const corners = $derived(
		kind === 'person' ? 'rounded-full' : size === 'lg' ? 'rounded-xl' : 'rounded-md'
	);
</script>

<span
	aria-hidden="true"
	class="inline-flex flex-none items-center justify-center font-semibold tracking-wide select-none {sizes[
		size
	]} {kinds[kind]} {corners} {stacked ? 'ring-2 ring-paper' : ''}"
>
	{#if kind === 'team'}<Icon name="people" />{:else}{initialsOf(name)}{/if}
</span>
