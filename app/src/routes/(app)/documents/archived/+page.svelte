<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Day from '#lib/ui/Day.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { buttonSm, problemBox } from '#lib/ui/styles.ts';
	import { oneAtATime } from '../../team/submit.svelte.ts';
	import type { PageProps } from './$types';

	/**
	 * The documents archived in the team that the person may bring back. Restoring one puts it in every
	 * list again, with the same text and record. Only people holding doc:delete get this page.
	 */
	let { data, form }: PageProps = $props();
	const { submit, ...busy } = oneAtATime();
	const problem = (id: string) => (form?.where === `restore:${id}` ? form.problem : undefined);
</script>

<svelte:head>
	<title>Archived documents · Kairan</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="space-y-8">
	<div class="space-y-2">
		<a class="text-sm text-mute hover:text-ink" href={resolve('/(app)/documents')}>Documents</a>
		<h1 class="text-[clamp(2rem,7vw,3rem)] tracking-[-0.02em]">Archived</h1>
		<p class="text-mute">
			These are in no list and their text cannot be changed. Bring one back to use it again.
		</p>
	</div>

	{#if data.documents.length === 0}
		<p class="text-mute">No document is archived.</p>
	{:else}
		<ul role="list" class="-mx-3 space-y-1 sm:-mx-4">
			{#each data.documents as doc (doc.id)}
				<li class="space-y-2 rounded-2xl px-3 py-3 sm:px-4">
					<div class="flex flex-wrap items-center gap-x-4 gap-y-3">
						<a
							class="flex min-w-0 flex-1 items-center gap-4"
							href={resolve('/(app)/documents/[id]', { id: doc.id })}
						>
							<span
								aria-hidden="true"
								class="inline-flex size-11 flex-none items-center justify-center rounded-xl bg-soft text-mute [&_svg]:size-5"
							>
								<Icon name="document" />
							</span>
							<span class="min-w-0">
								<span class="block truncate text-[1.0625rem] font-semibold">{doc.title}</span>
								<span class="mt-0.5 block truncate text-sm text-mute">
									archived <Day at={doc.archivedAt} />
								</span>
							</span>
						</a>
						<form method="POST" action="?/restore" use:enhance={submit}>
							<input type="hidden" name="document" value={doc.id} />
							<button
								class={buttonSm}
								type="submit"
								disabled={busy.pending}
								aria-label="Restore {doc.title}"
							>
								Restore
							</button>
						</form>
					</div>
					{#if problem(doc.id)}<p role="alert" class={problemBox}>{problem(doc.id)}</p>{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
