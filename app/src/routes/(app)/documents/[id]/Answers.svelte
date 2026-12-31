<script lang="ts">
	import type { AnswerShown } from '#lib/server/rounds/answers.ts';
	import Avatar from '#lib/ui/Avatar.svelte';

	/**
	 * What each person said about a change, objections and their reasons first. `settled`: its time is up,
	 * so saying nothing has counted as agreeing.
	 */
	let { answers, settled = false }: { answers: AnswerShown[]; settled?: boolean } = $props();

	const said = $derived({
		agree: settled ? 'agreed' : 'agrees',
		object: settled ? 'objected' : 'objects',
		silent: settled ? 'did not answer, counted as agreeing' : 'has not answered yet',
		left: settled
			? 'not counted: could no longer approve here'
			: 'not counted: can no longer approve here'
	});
	const you = $derived({
		...said,
		agree: settled ? 'agreed' : 'agree',
		object: settled ? 'objected' : 'object',
		silent: settled ? said.silent : 'have not answered yet'
	});
</script>

<ul role="list" aria-label="Answers" class="space-y-2.5">
	{#each answers as a, i (i)}
		<li class="flex items-start gap-2.5 text-sm">
			<Avatar name={a.who} size="sm" />
			<div class="min-w-0 flex-1 pt-1">
				<p class="leading-snug break-words">
					<span class="font-medium">{a.you ? 'You' : a.who}</span>
					<span class={a.answer === 'object' ? 'text-red' : 'text-mute'}>
						{a.you ? you[a.answer] : said[a.answer]}
					</span>
					{#if a.agentName}<span class="text-mute">, via assistant '{a.agentName}'</span>{/if}
				</p>
				{#if a.reason}
					<p class="mt-1 leading-relaxed break-words">{a.reason}</p>
				{/if}
				{#if a.evidence}
					<p class="mt-1 leading-relaxed break-words text-mute">What you told it: “{a.evidence}”</p>
				{/if}
			</div>
		</li>
	{/each}
</ul>
