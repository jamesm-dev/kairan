<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { LOOK_COOKIE, lookOf } from '#lib/look.ts';
	import { ONE_YEAR } from '#lib/sidebar.ts';

	/**
	 * "Kairan style", on or off: documents in the house style, or as plain Markdown. With script it
	 * switches at once and keeps the choice; without it the form does the same and comes back here.
	 */
	let on = $derived(lookOf(page.data.look) === 'kairan');
	const back = $derived(page.url.pathname + page.url.search);

	function flip(event: SubmitEvent) {
		event.preventDefault();
		on = !on;
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${LOOK_COOKIE}=${on ? 'kairan' : 'plain'}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
		// The layout reads the cookie again, so every document on the page takes the new look.
		void invalidateAll();
	}
</script>

<form method="POST" action={resolve('/look')} onsubmit={flip} class="flex-none">
	<input type="hidden" name="back" value={back} />
	<input type="hidden" name="look" value={on ? 'plain' : 'kairan'} />
	<button
		type="submit"
		role="switch"
		aria-checked={on}
		class="group relative inline-flex min-h-11 items-center gap-2.5 text-sm text-mute transition-colors duration-150 hover:text-ink"
	>
		<span
			aria-hidden="true"
			class="relative inline-flex h-5 w-9 flex-none items-center rounded-full p-0.5 transition-colors duration-150 {on
				? 'bg-accent'
				: 'bg-edge'}"
		>
			<span
				class="size-4 rounded-full bg-paper shadow-sm transition-transform duration-150 motion-reduce:transition-none {on
					? 'translate-x-4'
					: ''}"
			></span>
		</span>
		Kairan style
	</button>
</form>
