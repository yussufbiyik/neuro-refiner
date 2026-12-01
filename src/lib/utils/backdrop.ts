/**
 * Close a modal when the backdrop itself (not the dialog) is clicked. This is
 * implemented as an action so the markup stays free of non-semantic click
 * handlers on a presentation element.
 */
export function closeOnBackdrop(node: HTMLElement, callback: () => void) {
	let current = callback;
	const handle = (event: MouseEvent) => {
		if (event.target === node) current();
	};
	node.addEventListener('click', handle);
	return {
		update(next: () => void) {
			current = next;
		},
		destroy() {
			node.removeEventListener('click', handle);
		}
	};
}
