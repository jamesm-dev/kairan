<script lang="ts">
	const button =
		'inline-flex min-h-11 w-full flex-wrap items-center justify-center gap-x-2 rounded-[10px] border-2 border-line px-4 font-semibold text-mute';
</script>

<!-- Not built yet: shown so the page says what is coming, and switched off. Text only, no brand marks. -->
<p class="flex items-center gap-3 text-sm text-mute" aria-hidden="true">
	<span class="h-px flex-1 bg-line"></span>or<span class="h-px flex-1 bg-line"></span>
</p>
<div class="space-y-3">
	{#each ['Google', 'GitHub'] as provider (provider)}
		<button class={button} type="button" disabled>
			Continue with {provider}
			<span class="text-sm font-normal">Coming soon</span>
		</button>
	{/each}
</div>
