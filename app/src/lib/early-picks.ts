/**
 * A box ticked, or text typed, before a page's script starts is kept.
 *
 * The server sends every page ready to use, so someone on a slow phone can tick a box before the script
 * arrives. When it starts, Svelte writes each one-way `checked={…}` and `value={…}` again from the page's
 * data, which undid the tick: the box went back, and Save sent the old choice while the page still said it
 * was saved. (`bind:` keeps what was typed; one-way values do not. Lists keep their pick: their options
 * set `selected`, which the start leaves alone, and the lists set by `value` open only once it has run.)
 *
 * So the root layout calls this as the page starts, before any part of it is drawn: it notes each field
 * that differs from what the server sent. The function it returns, called once the page is drawn, puts
 * back what the start changed, and reports `input` and `change` as the person's own change would have.
 * Hidden fields and buttons never differ from what was sent. Passwords and files are left out: the start
 * never writes them, and a typed password is not worth holding. A reload or a step back is left out too:
 * the browser fills fields from the last visit then, which is not a pick, and may be older than the data.
 */
type Field = HTMLInputElement | HTMLTextAreaElement;

const ticks = (f: Field): f is HTMLInputElement => f.type === 'checkbox' || f.type === 'radio';

const held = (f: Field, sent?: boolean) =>
	ticks(f) ? String(sent ? f.defaultChecked : f.checked) : sent ? f.defaultValue : f.value;

export function keepEarlyPicks() {
	const visit = performance.getEntriesByType('navigation')[0] as
		PerformanceNavigationTiming | undefined;
	const fresh = !/^(reload|back_forward)$/.test(visit?.type ?? '');
	const picks = [...document.querySelectorAll<Field>('input,textarea')]
		.filter((f) => fresh && !/^(password|file)$/.test(f.type))
		.map((f) => [f, held(f)] as const)
		.filter(([f, now]) => now !== held(f, true));
	return () => {
		for (const [f, was] of picks) {
			if (!f.isConnected || held(f) === was) continue;
			if (ticks(f)) f.checked = was === 'true';
			else f.value = was;
			// A radio switched off is reported by the one switched on, as the browser itself does.
			if (was !== 'false' || f.type !== 'radio')
				for (const type of ['input', 'change']) f.dispatchEvent(new Event(type, { bubbles: true }));
		}
		picks.length = 0;
	};
}
