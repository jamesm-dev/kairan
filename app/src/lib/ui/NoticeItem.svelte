<script lang="ts">
	import Icon from '#lib/ui/Icon.svelte';
	import Moment from '#lib/ui/Moment.svelte';
	import type { NoticeItem } from '#lib/server/notices/read.ts';

	/**
	 * One notice as a row. It is a form with one button: opening it marks it read (for this person only)
	 * and goes to the document's activity, and it works without script. The document's own words are never
	 * here; only the reason its writer gave, quoted and named.
	 */
	let { item, action }: { item: NoticeItem; action: string } = $props();
</script>

<form method="POST" {action} class="-mx-3 sm:-mx-4">
	<input type="hidden" name="notice" value={item.id} />
	<button
		type="submit"
		class="group flex min-h-11 w-full items-center gap-4 rounded-2xl px-3 py-3.5 text-left transition-colors duration-150 hover:bg-soft sm:px-4"
	>
		<span
			aria-hidden="true"
			class="inline-flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-mute transition-colors duration-150 group-hover:bg-panel [&_svg]:size-5"
		>
			<Icon
				name={item.kind === 'returned_to_you' || item.kind === 'owner_edit' ? 'pencil' : 'activity'}
			/>
		</span>
		<span class="min-w-0 flex-1">
			<span class="block text-[1.0625rem] font-semibold">
				{#if item.unread}<span class="mr-2 rounded-md bg-ink px-1.5 py-0.5 text-xs text-paper">
						New
					</span><span class="sr-only">, </span>
				{/if}{item.line}
			</span>
			<span class="mt-0.5 block text-sm leading-relaxed text-mute">
				{item.documentTitle}{#if item.needsYou && item.stillWaits && item.deadline}, answer by
					<Moment at={item.deadline} />{/if}
			</span>
			{#if item.why}
				<span class="mt-1 block text-sm leading-relaxed">
					{item.why.from} said: “{item.why.words}”
				</span>
			{/if}
		</span>
	</button>
</form>
