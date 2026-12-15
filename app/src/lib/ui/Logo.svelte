<svg viewBox="0 0 100 100" aria-hidden="true">
	<polygon points="50,14 86,70 70,70 50,40 30,70 14,70" fill="currentColor" />
	<polygon class="second" points="50,60 86,92 70,92 50,74 30,92 14,92" />
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	.second {
		/* The mint alone is too pale to see on white, so it gets an outline in the text colour there. */
		fill: var(--mint);
		stroke: light-dark(currentColor, transparent);
		stroke-width: 2.5;
		stroke-linejoin: round;
	}
</style>
