<script module lang="ts">
	/** Kairan's few icons: 24 by 24, a line drawn in the text colour. Always decoration; the label is beside it. */
	export type IconName =
		| 'home'
		| 'document'
		| 'person'
		| 'people'
		| 'sign-out'
		| 'menu'
		| 'chevron-left'
		| 'chevron-right'
		| 'plus'
		| 'close'
		| 'heading'
		| 'bold'
		| 'italic'
		| 'bullets'
		| 'numbers'
		| 'link'
		| 'document-link'
		| 'download'
		| 'upload'
		| 'search'
		| 'activity'
		| 'expand'
		| 'key'
		| 'lock'
		| 'trash'
		| 'pencil';
</script>

<script lang="ts">
	let { name }: { name: IconName } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.75"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	class="block size-6 flex-none"
>
	{#if name === 'home'}
		<rect x="3.5" y="3.5" width="7" height="8" rx="1.5" />
		<rect x="13.5" y="3.5" width="7" height="5" rx="1.5" />
		<rect x="13.5" y="11.5" width="7" height="9" rx="1.5" />
		<rect x="3.5" y="14.5" width="7" height="6" rx="1.5" />
	{:else if name === 'document'}
		<path d="M14 3H7.5A1.5 1.5 0 0 0 6 4.5v15A1.5 1.5 0 0 0 7.5 21h9a1.5 1.5 0 0 0 1.5-1.5V7z" />
		<path d="M14 3v4h4" />
		<path d="M9 12.5h6M9 16h6" />
	{:else if name === 'person'}
		<circle cx="12" cy="8" r="3.5" />
		<path d="M5 20.5c.6-3.6 3.4-5.5 7-5.5s6.4 1.9 7 5.5" />
	{:else if name === 'people'}
		<circle cx="9" cy="8" r="3" />
		<path d="M3 19.5c.5-3.2 3-4.8 6-4.8s5.5 1.6 6 4.8" />
		<path d="M15.5 5.3a3 3 0 0 1 0 5.4M17.5 14.9c2 .5 3.2 2 3.5 4.6" />
	{:else if name === 'sign-out'}
		<path d="M10 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H10" />
		<path d="M15 8l4 4-4 4M19 12H9.5" />
	{:else if name === 'menu'}
		<path d="M4 6.5h16M4 12h16M4 17.5h16" />
	{:else if name === 'plus'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'close'}
		<path d="M6 6l12 12M18 6L6 18" />
	{:else if name === 'heading'}
		<path d="M6 5v14M17 5v14M6 12h11" />
	{:else if name === 'bold'}
		<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7.5a3.5 3.5 0 0 1 0 7H7z" />
	{:else if name === 'italic'}
		<path d="M11 5h7M6 19h7M14.5 5l-5 14" />
	{:else if name === 'bullets'}
		<path d="M10 6h10M10 12h10M10 18h10" />
		<circle cx="5" cy="6" r="1.25" fill="currentColor" stroke="none" />
		<circle cx="5" cy="12" r="1.25" fill="currentColor" stroke="none" />
		<circle cx="5" cy="18" r="1.25" fill="currentColor" stroke="none" />
	{:else if name === 'numbers'}
		<path
			d="M11 6h9M11 12h9M11 18h9M4.5 4.5L6 4v5M4 15.5a1.5 1.5 0 0 1 3 .25c0 1.25-3 1.75-3 3.25h3"
		/>
	{:else if name === 'link'}
		<path
			d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"
		/>
	{:else if name === 'document-link'}
		<path d="M7 5H4v14h3M10.5 5h-3v14h3M13.5 5h3v14h-3M17 5h3v14h-3" />
	{:else if name === 'download'}
		<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5" />
		<path d="M5 19.5h14" />
	{:else if name === 'upload'}
		<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5" />
		<path d="M5 19.5h14" />
	{:else if name === 'search'}
		<circle cx="11" cy="11" r="6" />
		<path d="M15.5 15.5L20 20" />
	{:else if name === 'activity'}
		<rect x="3.5" y="4.5" width="17" height="15" rx="2" />
		<path d="M14.5 4.5v15M17 8.5h1M17 11.5h1" />
	{:else if name === 'expand'}
		<path d="M14 4.5h5.5V10M19.5 4.5L13.5 10.5M10 19.5H4.5V14M4.5 19.5L10.5 13.5" />
	{:else if name === 'key'}
		<circle cx="8" cy="15.5" r="4" />
		<path d="M11 12.5L19.5 4M16 7.5l3 3" />
	{:else if name === 'lock'}
		<rect x="5" y="10.5" width="14" height="10" rx="2" />
		<path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
		<path d="M12 14.5v2.5" />
	{:else if name === 'trash'}
		<path d="M4.5 6.5h15" />
		<path d="M9.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v1.5" />
		<path d="M6.5 6.5l.8 12.1A2 2 0 0 0 9.3 20.5h5.4a2 2 0 0 0 2-1.9l.8-12.1" />
		<path d="M10.5 10.5v6M13.5 10.5v6" />
	{:else if name === 'pencil'}
		<path d="M4.5 19.5l.9-4L16 4.9a1.8 1.8 0 0 1 2.5 0l.6.6a1.8 1.8 0 0 1 0 2.5L8.5 18.6z" />
		<path d="M14 7l3 3" />
	{:else if name === 'chevron-left'}
		<path d="M14.5 6l-6 6 6 6" />
	{:else}
		<path d="M9.5 6l6 6-6 6" />
	{/if}
</svg>
