<script lang="ts">
	import './markdown.css';
	import { page } from '$app/state';
	import type { SafeHtml } from '#lib/documents/markdown/render.ts';
	import { lookOf } from '#lib/look.ts';

	/** HTML made by `render()` from `#lib/documents/markdown`. The type refuses any other string. */
	let { html }: { html: SafeHtml } = $props();

	// Kairan's style or plain Markdown: the reader's choice, from the "Kairan style" switch. The same
	// in the document and in the editor's preview, so the two never disagree.
	const look = $derived(lookOf(page.data.look));
</script>

<!--
	The only {@html} in the app. It is safe because `html` is the output of render(), which shows raw
	HTML as text, writes no style attribute, no image and no script, and keeps only web, email and
	internal links (proved by the table of cases in render.test.ts).
-->
<div class="md-body md-{look}">
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html html}
</div>
