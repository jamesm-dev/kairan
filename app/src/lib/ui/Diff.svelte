<script lang="ts">
	import type { DiffLine } from '#lib/documents/diff.ts';

	/**
	 * One step's change, as a code review shows it (ADR-0018): old lines on red with a "−", new lines on
	 * green with a "+", unchanged lines plain, and the words that changed marked inside them. Every piece
	 * is drawn as text: nothing a person wrote is ever read as HTML.
	 */
	let { lines }: { lines: DiffLine[] } = $props();

	const row = {
		same: '',
		removed: 'bg-red/8',
		added: 'bg-green/8'
	};
	const sign = { same: '', removed: '−', added: '+' };
	const said = { same: '', removed: 'Removed: ', added: 'Added: ' };
	const word = { same: '', removed: 'bg-red/20', added: 'bg-green/22' };
</script>

<div class="overflow-hidden rounded-lg bg-soft py-1 font-mono text-[0.8125rem] leading-relaxed">
	{#each lines as line, i (i)}
		<div class="flex {row[line.kind]}">
			<span
				aria-hidden="true"
				class="w-7 flex-none text-center select-none {line.kind === 'removed'
					? 'text-red'
					: 'text-green'}"
			>
				{sign[line.kind]}
			</span>
			<span class="min-w-0 flex-1 pr-3 break-words whitespace-pre-wrap">
				<span class="sr-only">
					{said[line.kind]}
				</span>{#each line.pieces as piece, k (k)}{#if piece.changed}<mark
							class="rounded-sm text-ink {word[line.kind]}"
						>
							{piece.text}
						</mark>{:else}{piece.text}{/if}{/each}{#if line.pieces.every((p) => p.text === '')}&nbsp;{/if}
			</span>
		</div>
	{/each}
</div>
