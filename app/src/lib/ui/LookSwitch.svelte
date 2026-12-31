<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { LOOK_COOKIE, lookOf } from '#lib/look.ts';
	import { ONE_YEAR } from '#lib/sidebar.ts';

	/**
	 * "Kairan style", on or off: documents in the house style, or as plain Markdown. With script it
	 * switches at once and keeps the choice; without it the form does the same and comes back here.
	 * On a phone the label stands beside the switch; from `md` up only the switch shows, and a card
	 * on hover or keyboard focus says what it does. The card is also the switch's description.
	 *
	 * `inForm`: inside another form (the editor's preview), where a form of its own cannot be. It is
	 * then a plain button, which needs script; so does the preview it sits in.
	 */
	let { inForm = false }: { inForm?: boolean } = $props();

	const uid = $props.id();
	const tip = `look-tip-${uid}`;
	let on = $derived(lookOf(page.data.look) === 'kairan');
	const back = $derived(page.url.pathname + page.url.search);

	function change() {
		on = !on;
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${LOOK_COOKIE}=${on ? 'kairan' : 'plain'}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
		// The layout reads the cookie again, so every document on the page takes the new look.
		void invalidateAll();
	}
</script>

{#snippet control()}
	<button
		type={inForm ? 'button' : 'submit'}
		role="switch"
		aria-checked={on}
		aria-describedby={tip}
		class="relative inline-flex min-h-11 items-center gap-2.5 text-sm text-mute transition-colors duration-150 hover:text-ink md:min-w-11 md:justify-center"
		onclick={inForm ? change : undefined}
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
		<span class="md:sr-only">Kairan style</span>
	</button>
	<span
		id={tip}
		role="tooltip"
		class="pointer-events-none absolute top-full right-0 z-40 w-64 translate-y-1 rounded-lg bg-ink px-3.5 py-2.5 text-left text-xs leading-relaxed text-paper opacity-0 shadow-pop transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-has-focus-visible:translate-y-0 group-has-focus-visible:opacity-100 motion-reduce:transition-none max-md:hidden"
	>
		<span class="block font-semibold">Kairan style</span>
		<span class="block opacity-75">
			On, documents look like the rest of Kairan. Off, they show as plain Markdown, the way most
			apps show it.
		</span>
	</span>
{/snippet}

{#if inForm}
	<span class="group relative flex-none">{@render control()}</span>
{:else}
	<form
		method="POST"
		action={resolve('/look')}
		onsubmit={(event) => {
			event.preventDefault();
			change();
		}}
		class="group relative flex-none"
	>
		<input type="hidden" name="back" value={back} />
		<input type="hidden" name="look" value={on ? 'plain' : 'kairan'} />
		{@render control()}
	</form>
{/if}
