<script lang="ts">
	let { width = 132 }: { width?: number } = $props();
</script>

<svg
	class="lemon"
	style={`width:${width}px`}
	viewBox="0 0 164 74"
	role="img"
	aria-label="Lemon Industries"
	fill="none"
	xmlns="http://www.w3.org/2000/svg"
>
	<ellipse cx="82" cy="37" rx="79" ry="33" stroke="currentColor" stroke-width="1.1" />
	<ellipse cx="82" cy="37" rx="60" ry="33" stroke="currentColor" stroke-width="0.55" opacity="0.7" />
	<ellipse cx="82" cy="37" rx="35" ry="33" stroke="currentColor" stroke-width="0.55" opacity="0.7" />
	<ellipse cx="82" cy="37" rx="14" ry="33" stroke="currentColor" stroke-width="0.55" opacity="0.7" />
	<path d="M3 37h158" stroke="currentColor" stroke-width="0.55" opacity="0.55" />
	<path d="M10 24.5c18 7 126 7 144 0" stroke="currentColor" stroke-width="0.45" opacity="0.4" />
	<path d="M10 49.5c18-7 126-7 144 0" stroke="currentColor" stroke-width="0.45" opacity="0.4" />
	<path d="M17 15.5c30 10 100 10 130 0" stroke="currentColor" stroke-width="0.45" opacity="0.25" />
	<path d="M17 58.5c30-10 100-10 130 0" stroke="currentColor" stroke-width="0.45" opacity="0.25" />
	<rect x="19" y="29" width="126" height="17" fill="#030706" />
	<text
		x="82"
		y="41.5"
		text-anchor="middle"
		fill="currentColor"
		font-family="Martian Mono, IBM Plex Mono, monospace"
		font-size="15.5"
		font-weight="600"
		letter-spacing="1.5"
	>LEMON</text>
	<path d="M74 61h16M76 64h12" stroke="currentColor" stroke-width="0.7" opacity="0.7" />
</svg>

<style>
	.lemon {
		display: block;
		max-width: 100%;
		height: auto;
		filter: drop-shadow(0 0 5px rgba(124, 243, 225, 0.18));
	}
</style>
