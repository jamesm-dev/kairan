<script lang="ts">
	import type { Attachment } from 'svelte/attachments';

	/**
	 * A document's title, typed where it stands and as large as it will read. It is one line of text that
	 * wraps and grows like the heading it becomes, so a long title is never cut off while it is written:
	 * Enter and pasted line breaks do not break it. `filled`: on a soft surface from the start, for a
	 * title already written, which would otherwise look like the heading it was a moment ago.
	 */
	let {
		value = $bindable(),
		id = 'title',
		filled = false
	}: { value: string; id?: string; filled?: boolean } = $props();

	// Browsers that do not size a box to its text yet (field-sizing) get the height set here.
	const grow: Attachment<HTMLTextAreaElement> = (box) => {
		void value;
		if (CSS.supports('field-sizing', 'content')) return;
		const fit = () => {
			box.style.height = 'auto';
			box.style.height = `${box.scrollHeight}px`;
		};
		fit();
		const watch = new ResizeObserver(fit);
		watch.observe(box.parentElement!);
		return () => watch.disconnect();
	};
</script>

<div>
	<label class="sr-only" for={id}>Title</label>
	<textarea
		{id}
		name="title"
		rows="1"
		required
		maxlength="200"
		autocomplete="off"
		placeholder="Untitled"
		bind:value={() => value, (typed) => (value = typed.replace(/\s*[\r\n]+\s*/g, ' '))}
		onkeydown={(event) => event.key === 'Enter' && event.preventDefault()}
		class={[
			'block field-sizing-content resize-none overflow-hidden font-display text-[clamp(2rem,7vw,3rem)] leading-[1.15] font-bold tracking-[-0.02em] transition-colors duration-150 placeholder:text-mute/50',
			filled
				? 'w-full rounded-xl bg-soft px-4 py-3 hover:bg-hi/60'
				: '-mx-2 w-[calc(100%+1rem)] rounded-lg bg-transparent px-2 hover:bg-soft/60 focus-visible:bg-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
		]}
		{@attach grow}></textarea>
</div>
