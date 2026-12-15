<!--
	The stacked-peaks mark, as drawn on the product spec's page. The upper peak takes the text colour;
	the lower one is mint, or --peak on a mint background, where the spec makes it white.
-->
<svg viewBox="0 0 100 100" aria-hidden="true">
	<polygon class="lower" points="50,60 86,92 70,92 50,74 30,92 14,92" />
	<polygon points="50,14 86,70 70,70 50,40 30,70 14,70" fill="currentColor" />
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	.lower {
		fill: var(--peak, var(--mint));
	}
</style>
