<script lang="ts">
	import { onMount } from 'svelte';

	onMount(() => {
		const root = document.documentElement;

		function press(event: PointerEvent) {
			if (event.pointerType === 'touch') return;
			root.classList.add('cursor-pressed');
		}

		function release() {
			root.classList.remove('cursor-pressed');
		}

		// pointermove with no buttons is the safety net for scrollbar drags and
		// pointer releases that happen outside the viewport.
		function move(event: PointerEvent) {
			if (event.buttons === 0) release();
		}

		document.addEventListener('pointerdown', press, true);
		document.addEventListener('pointermove', move, { passive: true });
		window.addEventListener('pointerup', release, true);
		window.addEventListener('pointercancel', release, true);
		window.addEventListener('blur', release);
		document.addEventListener('mouseleave', release);

		return () => {
			document.removeEventListener('pointerdown', press, true);
			document.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', release, true);
			window.removeEventListener('pointercancel', release, true);
			window.removeEventListener('blur', release);
			document.removeEventListener('mouseleave', release);
			root.classList.remove('cursor-pressed');
		};
	});
</script>
