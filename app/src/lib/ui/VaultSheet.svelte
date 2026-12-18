<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/ui/Icon.svelte';
	import { solidLg } from '#lib/ui/styles.ts';

	/**
	 * Download the whole team, or one department, as a zip of folders that opens as an Obsidian vault
	 * (ADR-0014 rule 4). It holds only the documents the person can read. A form that GETs
	 * `/documents/vault`, so the browser saves the file and stays on the page, with or without script.
	 * Opened by any button whose `popovertarget` is `id`.
	 */
	let {
		id,
		vault
	}: { id: string; vault: { teamName: string; departments: { id: string; name: string }[] } } =
		$props();

	let sheet: HTMLElement | undefined = $state();
	let chosen = $state('');
</script>

<div popover {id} class="sheet" aria-labelledby="{id}-heading" bind:this={sheet}>
	<!-- A file, not a page: /documents/vault would otherwise match the document page [id]. -->
	<form
		method="GET"
		data-sveltekit-reload
		action={resolve('/(app)/documents/vault')}
		class="flex min-h-0 flex-1 flex-col"
		onsubmit={() => setTimeout(() => sheet?.hidePopover(), 0)}
	>
		<div class="flex flex-none items-start justify-between gap-4 px-6 pt-6 pb-2">
			<div class="min-w-0">
				<h2 id="{id}-heading" class="font-sans text-lg font-semibold">Download as a vault</h2>
				<p class="mt-0.5 text-sm text-mute">
					A zip of folders that opens in Obsidian. Only the documents you can read.
				</p>
			</div>
			<button
				type="button"
				popovertarget={id}
				popovertargetaction="hide"
				aria-label="Close"
				class="relative -mt-1 -mr-2 inline-flex size-10 items-center justify-center rounded-full text-mute transition-colors duration-150 hover:bg-soft hover:text-ink [&_svg]:size-5"
			>
				<Icon name="close" />
			</button>
		</div>

		<div class="flex-1 overflow-y-auto px-6 pt-4 pb-6">
			<fieldset>
				<legend class="mb-3 font-sans text-sm font-semibold">What to download</legend>
				<div class="grid gap-2">
					<label
						class="flex cursor-pointer items-start gap-3 rounded-xl bg-soft px-4 py-3.5 ring-1 ring-transparent transition duration-150 hover:ring-line has-checked:bg-hi has-checked:ring-mute"
					>
						<input
							type="radio"
							name="department"
							value=""
							bind:group={chosen}
							class="mt-1 size-4 flex-none accent-current"
						/>
						<span>
							<span class="block text-sm font-semibold">The whole team</span>
							<span class="block text-xs leading-relaxed text-mute">{vault.teamName}</span>
						</span>
					</label>
					{#each vault.departments as d (d.id)}
						<label
							class="flex cursor-pointer items-start gap-3 rounded-xl bg-soft px-4 py-3.5 ring-1 ring-transparent transition duration-150 hover:ring-line has-checked:bg-hi has-checked:ring-mute"
						>
							<input
								type="radio"
								name="department"
								value={d.id}
								bind:group={chosen}
								class="mt-1 size-4 flex-none accent-current"
							/>
							<span>
								<span class="block text-sm font-semibold">{d.name}</span>
								<span class="block text-xs leading-relaxed text-mute">One department</span>
							</span>
						</label>
					{/each}
				</div>
			</fieldset>
		</div>

		<div class="flex-none border-t border-line px-6 py-4">
			<button type="submit" class="{solidLg} w-full">
				<Icon name="download" />Download
			</button>
		</div>
	</form>
</div>
