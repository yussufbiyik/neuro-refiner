<script lang="ts">
	import { onMount } from 'svelte';
	import {
		BINS,
		BIN_ORDER,
		FIELD_COLUMNS,
		FIELD_ROWS,
		LAYERS,
		MAX_NEURON_MULTIPLIER,
		NEURONS_PER_LAYER,
		ROW_HEIGHT,
		TOTAL_NEURONS,
		neuronIndex,
		neuronLayer,
		neuronRef,
		type BinId
	} from '#lib/core/constants';
	import { recipe } from '#lib/state/recipe.svelte';
	import { field } from '#lib/state/field.svelte';
	import { model } from '#lib/state/model.svelte';
	import { app } from '#lib/state/app.svelte';
	import { vibe } from '#lib/state/vibe.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';
	import Bin from '#lib/components/Bin.svelte';

	const ROW_H = ROW_HEIGHT;
	const LAYER_ROWS = NEURONS_PER_LAYER / FIELD_COLUMNS;
	const layerList = Array.from({ length: LAYERS }, (_, i) => i);
	const bins = BIN_ORDER.map((id) => BINS[id]);

	type CellVM = {
		g: number;
		col: number;
		value: string;
		selected: boolean;
		state: number;
		override: boolean;
		maliceHit: boolean;
		groupEdge: boolean;
		vibeSize: number;
		vibeWeight: number;
		vibeBrightness: number;
		vibeGlow: number;
	};
	type RowVM = {
		row: number;
		top: number;
		base: number;
		layerStart: number | null;
		cells: CellVM[];
	};
	type Chip = {
		id: number;
		value: string;
		x: number;
		y: number;
		dx: number;
		dy: number;
		delay: number;
		kind: BinId;
	};

	let scrollEl: HTMLDivElement;
	let canvasEl: HTMLDivElement;
	let viewportH = $state(460);
	let scrollTop = $state(0);
	let selected = new Set<number>();
	let selectedCount = $state(0);
	let selectionVersion = $state(0);
	let recentMalice = new Set<number>();
	let recentMaliceVersion = $state(0);
	let focusIndex = $state(0);
	let gridFocused = $state(false);
	let anchor: number | null = null;
	let selecting = false;
	let moveCandidate = false;
	let dragMode = $state(false);
	let hoveredBin = $state<BinId | null>(null);
	let flashBin = $state<BinId | null>(null);
	let ghostPos = $state({ x: 0, y: 0 });
	let ghostValues = $state<string[]>([]);
	let ghostExtra = $state(0);
	let manifestOpen = $state(false);
	let overrideOpen = $state(false);
	let statusMessage = $state('FIELD READY');
	let dropChips = $state<Chip[]>([]);
	let activePointerId: number | null = null;
	let pointerStart = { x: 0, y: 0 };
	let lastPointer = { x: 0, y: 0 };
	let autoScrollDir = 0;
	let autoScrollRaf: number | null = null;
	let flashTimer: ReturnType<typeof setTimeout> | null = null;
	let maliceTimer: ReturnType<typeof setTimeout> | null = null;
	let chipTimer: ReturnType<typeof setTimeout> | null = null;
	let chipCounter = 0;
	let resizeObserver: ResizeObserver | null = null;
	let observedRunEpoch = app.runEpoch;

	const firstVisibleRow = $derived(Math.max(0, Math.floor(scrollTop / ROW_H)));
	const lastVisibleRow = $derived(
		Math.min(FIELD_ROWS - 1, Math.floor((scrollTop + Math.max(80, viewportH)) / ROW_H))
	);
	const firstVisibleLayer = $derived(neuronLayer(firstVisibleRow * FIELD_COLUMNS));
	const lastVisibleLayer = $derived(neuronLayer(lastVisibleRow * FIELD_COLUMNS));
	const focusLayer = $derived(gridFocused ? neuronLayer(focusIndex) : firstVisibleLayer);
	const selectLayerTarget = $derived(gridFocused ? focusLayer : firstVisibleLayer);

	const visibleRows = $derived.by((): RowVM[] => {
		void selectionVersion;
		void recentMaliceVersion;
		void recipe.revision;
		void field.version;
		void vibe.revision;
		const start = Math.max(0, firstVisibleRow - 2);
		const end = Math.min(FIELD_ROWS, Math.ceil((scrollTop + viewportH) / ROW_H) + 2);
		const rows: RowVM[] = [];
		for (let row = start; row < end; row++) {
			const base = row * FIELD_COLUMNS;
			const cells: CellVM[] = [];
			for (let col = 0; col < FIELD_COLUMNS; col++) {
				const g = base + col;
				const visual = vibe.visualAt(g);
				cells.push({
					g,
					col,
					value: field.valueAt(g).toFixed(3),
					selected: selected.has(g),
					state: recipe.stateAt(g),
					override: recipe.hasOverride(g),
					maliceHit: recentMalice.has(g),
					groupEdge: col > 0 && col % 4 === 0,
					vibeSize: visual.size,
					vibeWeight: visual.weight,
					vibeBrightness: visual.brightness,
					vibeGlow: visual.glow
				});
			}
			rows.push({
				row,
				top: row * ROW_H,
				base,
				layerStart: row % LAYER_ROWS === 0 ? Math.floor(row / LAYER_ROWS) : null,
				cells
			});
		}
		return rows;
	});

	const selectionStats = $derived.by(() => {
		void selectionVersion;
		void recipe.revision;
		if (!selected.size) return null;
		let min = TOTAL_NEURONS;
		let max = -1;
		let sum = 0;
		let minEffect = 1;
		let maxEffect = 0;
		let overrides = 0;
		let dread = 0;
		let woe = 0;
		let malice = 0;
		let frolic = 0;
		let unbinned = 0;
		for (const g of selected) {
			if (g < min) min = g;
			if (g > max) max = g;
			const state = recipe.stateAt(g);
			if (state === 1) dread++;
			else if (state === 2) woe++;
			else if (state === 3) malice++;
			else if (state === 4) frolic++;
			else unbinned++;
			const effect = recipe.effectiveAt(g);
			sum += effect;
			minEffect = Math.min(minEffect, effect);
			maxEffect = Math.max(maxEffect, effect);
			if (recipe.hasOverride(g)) overrides++;
		}
		const count = selected.size;
		const minRow = Math.floor(min / FIELD_COLUMNS);
		const maxRow = Math.floor(max / FIELD_COLUMNS);
		const minCol = min % FIELD_COLUMNS;
		const maxCol = max % FIELD_COLUMNS;
		const isBlock = count === (maxRow - minRow + 1) * (maxCol - minCol + 1);
		const startLayer = neuronLayer(min);
		const endLayer = neuronLayer(max);
		let rangeLabel: string;
		if (isBlock && startLayer === endLayer) {
			rangeLabel = `L${String(startLayer).padStart(2, '0')} · N${String(neuronIndex(min)).padStart(4, '0')}–N${String(neuronIndex(max)).padStart(4, '0')}`;
		} else if (isBlock) {
			rangeLabel = i18n.t('L{start}–L{end} · BLOCK', {
				start: String(startLayer).padStart(2, '0'),
				end: String(endLayer).padStart(2, '0')
			});
		} else {
			rangeLabel = i18n.t('SCATTERED · {from} → {to}', {
				from: neuronRef(min),
				to: neuronRef(max)
			});
		}
		return {
			count,
			min,
			max,
			mean: count ? sum / count : 1,
			minEffect,
			maxEffect,
			overrides,
			isBlock,
			rangeLabel,
			mix: { dread, woe, malice, frolic, unbinned }
		};
	});

	const manifestRanges = $derived.by(() => {
		void selectionVersion;
		if (!manifestOpen || !selected.size) return [];
		return recipe.addressRanges([...selected].sort((a, b) => a - b));
	});

	function bumpSelection() {
		selectedCount = selected.size;
		selectionVersion++;
	}

	function clearSelection(silent = false) {
		if (!selected.size) {
			overrideOpen = false;
			manifestOpen = false;
			return;
		}
		selected = new Set();
		anchor = null;
		manifestOpen = false;
		overrideOpen = false;
		bumpSelection();
		if (!silent) statusMessage = i18n.t('SELECTION CLEARED');
	}

	function rectBetween(a: number, b: number): Set<number> {
		const ar = Math.floor(a / FIELD_COLUMNS);
		const ac = a % FIELD_COLUMNS;
		const br = Math.floor(b / FIELD_COLUMNS);
		const bc = b % FIELD_COLUMNS;
		const rowStart = Math.min(ar, br);
		const rowEnd = Math.max(ar, br);
		const colStart = Math.min(ac, bc);
		const colEnd = Math.max(ac, bc);
		const out = new Set<number>();
		for (let row = rowStart; row <= rowEnd; row++) {
			for (let col = colStart; col <= colEnd; col++) {
				out.add(row * FIELD_COLUMNS + col);
			}
		}
		return out;
	}

	function indexFromPoint(clientX: number, clientY: number): number | null {
		if (!canvasEl) return null;
		const rect = canvasEl.getBoundingClientRect();
		const style = getComputedStyle(canvasEl);
		const gutter = parseFloat(style.getPropertyValue('--gutter')) || 82;
		const row = Math.floor((clientY - rect.top) / ROW_H);
		const x = clientX - rect.left - gutter;
		const cellWidth = (rect.width - gutter) / FIELD_COLUMNS;
		if (row < 0 || row >= FIELD_ROWS || x < 0 || cellWidth <= 0) return null;
		const col = Math.floor(x / cellWidth);
		if (col < 0 || col >= FIELD_COLUMNS) return null;
		return row * FIELD_COLUMNS + col;
	}

	function binFromPoint(clientX: number, clientY: number): BinId | null {
		if (typeof document === 'undefined') return null;
		for (const element of document.querySelectorAll<HTMLElement>('[data-bin]')) {
			const rect = element.getBoundingClientRect();
			if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
				return element.dataset.bin as BinId;
			}
		}
		return null;
	}

	function binElement(bin: BinId): HTMLElement | null {
		return document.querySelector<HTMLElement>(`[data-bin="${bin}"]`);
	}

	function handleScroll() {
		if (!scrollEl) return;
		scrollTop = scrollEl.scrollTop;
	}

	function measure() {
		if (!scrollEl) return;
		viewportH = scrollEl.clientHeight;
	}

	onMount(() => {
		measure();
		resizeObserver = new ResizeObserver(measure);
		if (scrollEl) resizeObserver.observe(scrollEl);
		return () => {
			resizeObserver?.disconnect();
			stopAutoScroll();
			if (flashTimer) clearTimeout(flashTimer);
			if (maliceTimer) clearTimeout(maliceTimer);
			if (chipTimer) clearTimeout(chipTimer);
			document.body.classList.remove('nr-dragging');
		};
	});

	$effect(() => {
		const epoch = app.runEpoch;
		if (epoch === observedRunEpoch) return;
		observedRunEpoch = epoch;
		selected = new Set();
		anchor = null;
		manifestOpen = false;
		overrideOpen = false;
		bumpSelection();
		if (scrollEl) scrollEl.scrollTop = 0;
		scrollTop = 0;
	});

	function scrollToIndex(index: number, center = true) {
		if (!scrollEl) return;
		const row = Math.floor(index / FIELD_COLUMNS);
		const targetTop = row * ROW_H;
		if (center) {
			scrollEl.scrollTop = Math.max(0, targetTop - viewportH / 2 + ROW_H / 2);
		} else if (targetTop < scrollEl.scrollTop) {
			scrollEl.scrollTop = targetTop;
		} else if (targetTop + ROW_H > scrollEl.scrollTop + viewportH) {
			scrollEl.scrollTop = targetTop + ROW_H - viewportH;
		}
		scrollTop = scrollEl.scrollTop;
	}

	function jumpToLayer(layer: number) {
		focusIndex = Math.max(0, Math.min(TOTAL_NEURONS - 1, layer * NEURONS_PER_LAYER));
		if (scrollEl) {
			scrollEl.scrollTop = layer * LAYER_ROWS * ROW_H;
			scrollTop = scrollEl.scrollTop;
		}
		statusMessage = i18n.t('VIEW L{layer}', { layer: String(layer).padStart(2, '0') });
	}

	function selectLayer() {
		const layer = selectLayerTarget;
		const start = layer * NEURONS_PER_LAYER;
		selected = rectBetween(start, start + NEURONS_PER_LAYER - 1);
		anchor = start;
		focusIndex = start;
		bumpSelection();
		statusMessage = i18n.t('SELECTED L{layer} · {count} NEURONS', {
			layer: String(layer).padStart(2, '0'),
			count: NEURONS_PER_LAYER
		});
	}

	function handlePointerDown(event: PointerEvent) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		if (!scrollEl || !canvasEl || activePointerId !== null) return;
		const index = indexFromPoint(event.clientX, event.clientY);
		if (index === null) return;
		event.preventDefault();
		canvasEl.setPointerCapture(event.pointerId);
		activePointerId = event.pointerId;
		lastPointer = { x: event.clientX, y: event.clientY };
		pointerStart = { ...lastPointer };
		focusIndex = index;
		gridFocused = true;
		canvasEl.focus({ preventScroll: true });
		manifestOpen = false;
		overrideOpen = false;
		const additive = event.ctrlKey || event.metaKey;
		const extend = event.shiftKey;

		if (extend) {
			const start = anchor ?? index;
			anchor = start;
			selecting = true;
			moveCandidate = false;
			selected = rectBetween(start, index);
			bumpSelection();
			statusMessage = i18n.t('{count} NEURONS MARKED', { count: selected.size });
			return;
		}

		if (additive) {
			const next = new Set(selected);
			if (next.has(index)) next.delete(index);
			else next.add(index);
			selected = next;
			anchor = index;
			selecting = false;
			moveCandidate = false;
			bumpSelection();
			statusMessage = selected.size
				? i18n.t('{count} NEURONS MARKED', { count: selected.size })
				: i18n.t('SELECTION CLEARED');
			return;
		}

		if (selected.has(index)) {
			moveCandidate = true;
			selecting = false;
			statusMessage = i18n.t('DRAG TO A BIN TO FILE THE MARKED BLOCK');
			return;
		}

		anchor = index;
		selected = new Set([index]);
		selecting = true;
		moveCandidate = false;
		bumpSelection();
		statusMessage = i18n.t('1 NEURON MARKED');
	}

	function handlePointerMove(event: PointerEvent) {
		if (activePointerId === null || event.pointerId !== activePointerId) return;
		lastPointer = { x: event.clientX, y: event.clientY };
		if (moveCandidate) {
			const dx = event.clientX - pointerStart.x;
			const dy = event.clientY - pointerStart.y;
			if (Math.hypot(dx, dy) > 6) beginDrag();
		}
		if (dragMode) {
			updateGhostPosition(event.clientX, event.clientY);
			hoveredBin = binFromPoint(event.clientX, event.clientY);
			return;
		}
		if (selecting && anchor !== null) {
			const index = indexFromPoint(event.clientX, event.clientY);
			if (index !== null) {
				selected = rectBetween(anchor, index);
				focusIndex = index;
				bumpSelection();
				manifestOpen = false;
				statusMessage = i18n.t('{count} NEURONS MARKED', { count: selected.size });
			}
			updateAutoScroll(event.clientY);
		}
	}

	function handlePointerUp(event: PointerEvent) {
		if (activePointerId === null || event.pointerId !== activePointerId) return;
		const dropTarget = dragMode ? binFromPoint(event.clientX, event.clientY) : null;
		if (dragMode) {
			if (dropTarget) applyToBin(dropTarget, [...selected], { x: event.clientX, y: event.clientY });
			else statusMessage = i18n.t('FILING ABORTED · BLOCK RETAINED');
		} else if (selected.size) {
			statusMessage = i18n.t('{count} NEURONS MARKED · DRAG TO A BIN', { count: selected.size });
		}
		finishPointer();
	}

	function handlePointerCancel() {
		if (dragMode) statusMessage = i18n.t('FILING ABORTED · BLOCK RETAINED');
		finishPointer();
	}

	function finishPointer() {
		stopAutoScroll();
		if (canvasEl && activePointerId !== null) {
			try {
				canvasEl.releasePointerCapture(activePointerId);
			} catch {
				/* noop */
			}
		}
		activePointerId = null;
		selecting = false;
		moveCandidate = false;
		dragMode = false;
		hoveredBin = null;
		document.body.classList.remove('nr-dragging');
	}

	function beginDrag() {
		if (!selected.size) return;
		selecting = false;
		moveCandidate = false;
		dragMode = true;
		manifestOpen = false;
		overrideOpen = false;
		const values = [...selected].slice(0, 6);
		ghostValues = values.map((g) => field.valueAt(g).toFixed(3));
		ghostExtra = Math.max(0, selected.size - values.length);
		updateGhostPosition(lastPointer.x, lastPointer.y);
		document.body.classList.add('nr-dragging');
		statusMessage = i18n.t('MARKED {count} · DRAG TO A BIN', { count: selected.size });
	}

	function updateGhostPosition(x: number, y: number) {
		const maxX = typeof window !== 'undefined' ? window.innerWidth - 210 : x;
		const maxY = typeof window !== 'undefined' ? window.innerHeight - 150 : y;
		ghostPos = { x: Math.max(8, Math.min(maxX, x + 16)), y: Math.max(8, Math.min(maxY, y - 18)) };
	}

	function startAutoScroll(direction: number) {
		stopAutoScroll();
		const tick = () => {
			if (!selecting || !scrollEl) {
				autoScrollRaf = null;
				return;
			}
			scrollEl.scrollTop += direction * Math.max(10, Math.round(viewportH * 0.035));
			scrollTop = scrollEl.scrollTop;
			const index = indexFromPoint(lastPointer.x, lastPointer.y);
			if (index !== null && anchor !== null) {
				selected = rectBetween(anchor, index);
				focusIndex = index;
				bumpSelection();
			}
			autoScrollRaf = requestAnimationFrame(tick);
		};
		autoScrollRaf = requestAnimationFrame(tick);
	}

	function updateAutoScroll(clientY: number) {
		if (!scrollEl || !selecting) return;
		const rect = scrollEl.getBoundingClientRect();
		let direction = 0;
		if (clientY < rect.top + 30) direction = -1;
		else if (clientY > rect.bottom - 30) direction = 1;
		if (direction === 0) {
			stopAutoScroll();
			return;
		}
		if (direction !== autoScrollDir || autoScrollRaf === null) {
			autoScrollDir = direction;
			startAutoScroll(direction);
		}
	}

	function stopAutoScroll() {
		if (autoScrollRaf !== null) {
			cancelAnimationFrame(autoScrollRaf);
			autoScrollRaf = null;
		}
		autoScrollDir = 0;
	}

	function handleGridKeyDown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const key = event.key;
		let next: number | null = null;
		const row = Math.floor(focusIndex / FIELD_COLUMNS);
		if (key === 'ArrowLeft') next = Math.max(0, focusIndex - 1);
		else if (key === 'ArrowRight') next = Math.min(TOTAL_NEURONS - 1, focusIndex + 1);
		else if (key === 'ArrowUp') next = Math.max(0, focusIndex - FIELD_COLUMNS);
		else if (key === 'ArrowDown') next = Math.min(TOTAL_NEURONS - 1, focusIndex + FIELD_COLUMNS);
		else if (key === 'Home') next = row * FIELD_COLUMNS;
		else if (key === 'End') next = row * FIELD_COLUMNS + FIELD_COLUMNS - 1;
		else if (key === 'PageUp') next = Math.max(0, focusIndex - Math.floor(viewportH / ROW_H) * FIELD_COLUMNS);
		else if (key === 'PageDown')
			next = Math.min(TOTAL_NEURONS - 1, focusIndex + Math.floor(viewportH / ROW_H) * FIELD_COLUMNS);
		else if (key === ' ') {
			event.preventDefault();
			const nextSelection = new Set(selected);
			if (nextSelection.has(focusIndex)) nextSelection.delete(focusIndex);
			else nextSelection.add(focusIndex);
			selected = nextSelection;
			anchor = focusIndex;
			bumpSelection();
			statusMessage = selected.size
				? i18n.t('{count} NEURONS MARKED', { count: selected.size })
				: i18n.t('SELECTION CLEARED');
			return;
		} else {
			return;
		}
		event.preventDefault();
		if (next === null) return;
		if (event.shiftKey) {
			const start = anchor ?? focusIndex;
			anchor = start;
			selected = rectBetween(start, next);
			bumpSelection();
			statusMessage = i18n.t('{count} NEURONS MARKED', { count: selected.size });
		} else {
			selected = new Set([next]);
			anchor = next;
			bumpSelection();
			statusMessage = i18n.t('{ref} MARKED', { ref: neuronRef(next) });
		}
		focusIndex = next;
		scrollToIndex(next, false);
	}

	function handleWindowKeyDown(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		if (
			target &&
			(target.tagName === 'INPUT' ||
				target.tagName === 'TEXTAREA' ||
				target.tagName === 'SELECT' ||
				target.isContentEditable)
		) {
			return;
		}
		if (app.overlay) return;
		if (event.key === 'Escape') {
			if (manifestOpen || overrideOpen) {
				manifestOpen = false;
				overrideOpen = false;
			} else {
				clearSelection();
			}
			return;
		}
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
			event.preventDefault();
			selectLayer();
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (!selected.size) return;
		const key = event.key.toLowerCase();
		if (key === 'm' || key === 'k') {
			event.preventDefault();
			assignSelected('malice');
		} else if (key === 'd') {
			event.preventDefault();
			assignSelected('dread');
		} else if (key === 'w' || key === 'e') {
			event.preventDefault();
			assignSelected('woe');
		} else if (key === 'f' || key === 'ş' || key === 's') {
			event.preventDefault();
			assignSelected('frolic');
		}
	}

	function assignSelected(bin: BinId) {
		if (!selected.size) {
			statusMessage = i18n.t('NO SELECTION · MARK A BLOCK FIRST');
			return;
		}
		const element = binElement(bin);
		const rect = element?.getBoundingClientRect();
		const origin = rect
			? { x: rect.left + rect.width / 2, y: rect.top + 10 }
			: { x: window.innerWidth / 2, y: window.innerHeight - 80 };
		applyToBin(bin, [...selected], origin);
	}

	function applyToBin(bin: BinId, indices: number[], origin: { x: number; y: number }) {
		if (!indices.length) {
			statusMessage = i18n.t('NO SELECTION · MARK A BLOCK FIRST');
			return;
		}
		const count = indices.length;
		recipe.assign(indices, bin);
		if (bin === 'malice') {
			recentMalice = new Set(indices);
			recentMaliceVersion++;
			if (maliceTimer) clearTimeout(maliceTimer);
			maliceTimer = setTimeout(() => {
				recentMalice = new Set();
				recentMaliceVersion++;
			}, 520);
		}
		const label = i18n.t(BINS[bin].label);
		statusMessage = i18n.t('FILED {count} → {label}', {
			count: String(count).padStart(3, '0'),
			label
		});
		app.notify(i18n.t('FILED {count} → {label}', { count, label }), bin === 'malice' ? 'warn' : 'ok');
		flashBin = null;
		if (flashTimer) clearTimeout(flashTimer);
		flashTimer = setTimeout(() => {
			flashBin = bin;
			flashTimer = setTimeout(() => {
				flashBin = null;
			}, 440);
		}, 20);
		spawnChips(indices, origin, bin);
	}

	function spawnChips(indices: number[], origin: { x: number; y: number }, bin: BinId) {
		const element = binElement(bin);
		const rect = element?.getBoundingClientRect();
		if (!rect) return;
		const picks = indices.slice(0, 10);
		const chips: Chip[] = picks.map((g, index) => {
			const targetX = rect.left + 24 + Math.random() * Math.max(10, rect.width - 48);
			const targetY = rect.top + 16 + Math.random() * Math.min(28, rect.height * 0.35);
			return {
				id: ++chipCounter,
				value: bin === 'malice' ? '×' : field.valueAt(g).toFixed(3),
				x: origin.x + (Math.random() * 20 - 10),
				y: origin.y + (Math.random() * 16 - 8),
				dx: targetX - origin.x,
				dy: targetY - origin.y,
				delay: index * 18,
				kind: bin
			};
		});
		dropChips = [...dropChips, ...chips].slice(-22);
		const snapshot = new Set(dropChips.map((chip) => chip.id));
		if (chipTimer) clearTimeout(chipTimer);
		chipTimer = setTimeout(() => {
			dropChips = dropChips.filter((chip) => !snapshot.has(chip.id));
		}, 1100);
	}

	function setIntensity(event: Event) {
		recipe.setIntensity(Number((event.currentTarget as HTMLInputElement).value));
	}

	function openOverride() {
		if (!selected.size) return;
		manifestOpen = false;
		overrideOpen = !overrideOpen;
	}
</script>

<div class="refine-screen screen">
	<section class="field-panel">
		<header class="field-toolbar">
			<div class="field-identity">
				<div class="field-heading">
					<h2>{i18n.t('NEURON FIELD')}</h2>
				</div>
				<div class="field-subline">
					<span>{i18n.t('MLP / {layers} LAYERS × {neurons}', { layers: LAYERS, neurons: NEURONS_PER_LAYER.toLocaleString() })}</span>
					<span class="sub-sep"></span>
					<span>{i18n.t('VIEW L{from}–L{to}', { from: String(firstVisibleLayer).padStart(2, '0'), to: String(lastVisibleLayer).padStart(2, '0') })}</span>
					<span class="sub-sep"></span>
					<span>{i18n.t('{count} NEURONS', { count: TOTAL_NEURONS.toLocaleString() })}</span>
				</div>
			</div>

			<div class="field-actions">
				{#if !model.isReady}
					<button type="button" class="runtime-chip" onclick={() => app.openOverlay('model')}>
						<i></i>{i18n.t('MOUNT MODEL')}
					</button>
				{/if}
				<label class="layer-jump">
					<span>{i18n.t('LAYER')}</span>
					<select
						value={String(firstVisibleLayer)}
						aria-label={i18n.t('Jump to model layer')}
						onchange={(event) => jumpToLayer(Number(event.currentTarget.value))}
					>
						{#each layerList as layer}
							<option value={String(layer)}>L{String(layer).padStart(2, '0')}</option>
						{/each}
					</select>
				</label>
				<button type="button" class="btn" onclick={selectLayer}>{i18n.t('SELECT L{layer}', { layer: String(selectLayerTarget).padStart(2, '0') })}</button>
			</div>
		</header>

		<div
			class="field-scroll"
			bind:this={scrollEl}
			onscroll={handleScroll}
			class:field-dragging={dragMode}
		>
			<div
				class="field-canvas"
				bind:this={canvasEl}
				style={`height:${FIELD_ROWS * ROW_H}px`}
				role="grid"
				tabindex="0"
				onpointerdown={handlePointerDown}
				onpointermove={handlePointerMove}
				onpointerup={handlePointerUp}
				onpointercancel={handlePointerCancel}
				aria-label={i18n.t('MLP neuron field. Drag diagonally to select a rectangular block. Shift extends, Control toggles single neurons. Press M, D, W or F to file marked neurons. Unbinned neurons remain acceptable.')}
				aria-rowcount={FIELD_ROWS}
				aria-colcount={FIELD_COLUMNS}
				aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight Space m k d w e f ş s"
				aria-activedescendant={gridFocused ? `neuron-${focusIndex}` : undefined}
				onfocus={() => (gridFocused = true)}
				onblur={() => (gridFocused = false)}
				onkeydown={handleGridKeyDown}
			>
				{#each visibleRows as row (row.row)}
					<div class="neuron-row" class:layer-start={row.layerStart !== null} role="row" aria-rowindex={row.row + 1} style={`top:${row.top}px`}>
						<div class="row-id" role="rowheader">
							<span class="row-number">{String(row.base).padStart(5, '0')}</span>
							{#if row.layerStart !== null}
								<span class="layer-tag">L{String(row.layerStart).padStart(2, '0')}</span>
							{/if}
						</div>
						{#each row.cells as cell (cell.g)}
							<span
								id={`neuron-${cell.g}`}
								class="neuron"
								class:selected={cell.selected}
								class:st-dread={cell.state === 1}
								class:st-woe={cell.state === 2}
								class:st-malice={cell.state === 3}
								class:st-frolic={cell.state === 4}
								class:has-override={cell.override}
								class:malice-hit={cell.maliceHit}
								class:group-edge={cell.groupEdge}
								class:focus-cell={gridFocused && focusIndex === cell.g}
								style={`--vibe-size:${cell.vibeSize}px;--vibe-weight:${cell.vibeWeight};--vibe-light:${cell.vibeBrightness};--vibe-glow:${cell.vibeGlow}`}
								role="gridcell"
								aria-selected={cell.selected}
								aria-label={`${neuronRef(cell.g)}. ${i18n.t('Reading {value}', { value: cell.value })}. ${
									cell.state === 0
										? i18n.t('Unbinned; acceptable')
										: i18n.t('Filed {bin}', {
												bin: i18n.t(
													cell.state === 1
														? 'DREAD'
														: cell.state === 2
															? 'WOE'
															: cell.state === 3
																? 'MALICE'
																: 'FROLIC'
												)
											})
								}`}
							>
								{cell.value}
							</span>
						{/each}
					</div>
				{/each}
			</div>
		</div>
	</section>

	<div class="selection-wrap">
		{#if manifestOpen && selectionStats}
			<div class="manifest tech-panel">
				<div class="manifest-head">
					<span class="label">{i18n.t('SELECTION MANIFEST')}</span>
					<span class="manifest-sub">{selectionStats.rangeLabel}</span>
					<button type="button" class="manifest-close" aria-label={i18n.t('Close selection manifest')} onclick={() => (manifestOpen = false)}>×</button>
				</div>
				<div class="manifest-list">
					{#each manifestRanges as range}
						<button type="button" class="manifest-row" onclick={() => scrollToIndex(range.start)}>
							<span class="manifest-ref">{range.label}</span>
							<span class="manifest-global">G{String(range.start).padStart(5, '0')}–{String(range.end).padStart(5, '0')}</span>
							<span class="manifest-count">{range.count} {i18n.t('NEURONS')}</span>
						</button>
					{/each}
				</div>
				<div class="manifest-foot">
					<span>{i18n.t('{count} neurons · {ranges} contiguous ranges', { count: selectionStats.count, ranges: manifestRanges.length })}</span>
					<span>{i18n.t('Addresses are layer-major')}</span>
				</div>
			</div>
		{/if}
		{#if overrideOpen && selectionStats}
			<div class="override-panel tech-panel">
				<div class="override-head">
					<span class="label">{i18n.t('GROUP OVERRIDE')}</span>
					<button type="button" aria-label={i18n.t('Close group override')} onclick={() => (overrideOpen = false)}>×</button>
				</div>
				<p>
					{i18n.t('Set an exact per-neuron multiplier for the marked block. This overrides the bin effect until cleared.')}
				</p>
				<div class="override-control">
					<input
						class="phosphor-range cyan"
						type="range"
						min="0"
						max={MAX_NEURON_MULTIPLIER}
						step="0.01"
						value={selectionStats.mean}
						style={`--pct:${(selectionStats.mean / MAX_NEURON_MULTIPLIER) * 100}%`}
						disabled={selectionStats.count === selectionStats.mix.malice}
						aria-label={i18n.t('Set per-neuron override multiplier for marked neurons')}
						aria-valuetext={`${Math.round(selectionStats.mean * 100)}% ${i18n.t('percent effective influence')}`}
						oninput={(event) => {
							if (!selected.size) return;
							recipe.setOverride(selected, Number(event.currentTarget.value));
							statusMessage = i18n.t('GROUP OVERRIDE APPLIED');
						}}
					/>
					<span class="override-value">{selectionStats.mean.toFixed(2)}×</span>
				</div>
				<div class="override-actions">
					<span>{selectionStats.overrides} {i18n.t('OVERRIDE')}</span>
					<button
						type="button"
						class="btn small"
						onclick={() => {
							recipe.clearOverrides(selected);
							statusMessage = i18n.t('OVERRIDES CLEARED · BIN EFFECT RESTORED');
						}}
					>{i18n.t('USE BIN EFFECT')}</button>
				</div>
			</div>
		{/if}

		<div class="selection-bar" class:has-selection={!!selectionStats}>
			{#if selectionStats}
				<div class="sel-leading">
					<span class="sel-count">{String(selectionStats.count).padStart(3, '0')}</span>
					<span class="sel-unit">{i18n.t('NEURONS')}</span>
					<button type="button" class="sel-range" onclick={() => { manifestOpen = !manifestOpen; overrideOpen = false; }} title={i18n.t('Show exact neuron addresses')}>
						{selectionStats.rangeLabel}
					</button>
				</div>
				<div class="sel-mix">
					<span class="mix malice"><i></i>{i18n.t('MALICE')} {selectionStats.mix.malice}</span>
					<span class="mix dread"><i></i>{i18n.t('DREAD')} {selectionStats.mix.dread}</span>
					<span class="mix woe"><i></i>{i18n.t('WOE')} {selectionStats.mix.woe}</span>
					<span class="mix frolic"><i></i>{i18n.t('FROLIC')} {selectionStats.mix.frolic}</span>
					<span class="mix free"><i></i>{i18n.t('UNBINNED')} {selectionStats.mix.unbinned}</span>
				</div>
				<div class="sel-actions">
					<button type="button" class="btn small" onclick={openOverride}>
						{i18n.t('OVERRIDE')}{selectionStats.overrides ? ` ${selectionStats.overrides}` : ''}
					</button>
					<button type="button" class="btn small danger" onclick={() => assignSelected('malice')}>{i18n.t('MALICE')}</button>
					<button
						type="button"
						class="btn small quiet"
						onclick={() => {
							recipe.unassign(selected);
							statusMessage = i18n.t('MARKED NEURONS RETURNED TO UNBINNED');
						}}
					>{i18n.t('UNBIN')}</button>
					<button type="button" class="btn small quiet" onclick={() => clearSelection()}>{i18n.t('CLEAR')}</button>
				</div>
			{:else}
				<div class="sel-empty">
					<span class="sel-empty-label">{i18n.t('NO SELECTION')}</span>
					<span class="sel-hint">{i18n.t('DRAG A RECTANGLE TO MARK NEURONS · SHIFT EXTENDS · CTRL TOGGLES')}</span>
				</div>
				<div class="sel-keys">{i18n.t('M MALICE · D DREAD · W WOE · F FROLIC · CTRL+A LAYER')}</div>
				<div class="acceptable-readout">
					<span>{i18n.t('ACCEPTABLE')}</span>
					<b>{recipe.counts.unbinned.toLocaleString()}</b>
					<span>{i18n.t('UNBINNED')}</span>
				</div>
			{/if}
		</div>
	</div>

	<div class="bin-row">
		{#each bins as bin}
			<Bin
				{bin}
				count={recipe.counts[bin.id]}
				multiplier={recipe.effectiveBins[bin.id]}
				hovered={dragMode && hoveredBin === bin.id}
				flash={flashBin === bin.id}
				dragActive={dragMode}
			/>
		{/each}
	</div>

	<div class="global-bar">
		<div class="global-title">
			<span class="global-key">{i18n.t('GLOBAL INFLUENCE')}</span>
			<span class="global-value">{recipe.intensity.toFixed(2)}×</span>
		</div>
		<div class="global-slider-wrap">
			<span class="global-bound">0</span>
			<input
				class="phosphor-range cyan global-slider"
				type="range"
				min="0"
				max="2"
				step="0.01"
				value={recipe.intensity}
				style={`--pct:${(recipe.intensity / 2) * 100}%`}
				aria-label={i18n.t('Global influence multiplier for Dread and Woe bins')}
				aria-valuetext={`${recipe.intensity.toFixed(2)}×; ${i18n.t('DREAD')} ${recipe.effectiveBins.dread.toFixed(2)}, ${i18n.t('WOE')} ${recipe.effectiveBins.woe.toFixed(2)}`}
				oninput={setIntensity}
			/>
			<span class="global-bound">2</span>
		</div>
		<div class="global-readout">
			<span class="g-dread">{i18n.t('DREAD')} {recipe.effectiveBins.dread.toFixed(2)}×</span>
			<span class="g-woe">{i18n.t('WOE')} {recipe.effectiveBins.woe.toFixed(2)}×</span>
			<span class="g-frolic">{i18n.t('FROLIC')} {recipe.effectiveBins.frolic.toFixed(2)}×</span>
			<span class="g-acceptable">{i18n.t('ACCEPTABLE (UNBINNED) 1.000×')}</span>
		</div>
	</div>

	{#if dragMode}
		<div class="drag-ghost" style={`transform:translate3d(${ghostPos.x}px, ${ghostPos.y}px, 0)`}>
			<div class="ghost-head">
				<span class="ghost-count">{String(selectedCount).padStart(3, '0')}</span>
				<span class="ghost-unit">{i18n.t('NEURONS')}</span>
				<span class="ghost-file">{hoveredBin ? `${i18n.t('RELEASE TO FILE')} → ${i18n.t(BINS[hoveredBin].label)}` : i18n.t('DRAG TO FILE')}</span>
			</div>
			<div class="ghost-digits">
				{#each ghostValues as value}
					<span>{value}</span>
				{/each}
				{#if ghostExtra}
					<span class="ghost-more">+{ghostExtra}</span>
				{/if}
			</div>
		</div>
	{/if}

	{#each dropChips as chip (chip.id)}
		<span
			class="drop-chip {chip.kind}"
			style={`left:${chip.x}px;top:${chip.y}px;--dx:${chip.dx}px;--dy:${chip.dy}px;animation-delay:${chip.delay}ms`}
		>
			{chip.value}
		</span>
	{/each}

	<div class="sr-only" role="status" aria-live="polite">{statusMessage}</div>
</div>

<svelte:window onkeydown={handleWindowKeyDown} />

<style>
	.refine-screen {
		gap: var(--sp-2, 8px);
	}
	.field-panel {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		background:
			linear-gradient(180deg, rgba(124, 243, 225, 0.02), transparent 100px),
			rgba(2, 7, 6, 0.42);
	}
	.field-toolbar {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--sp-4, 16px);
		padding: var(--sp-2, 8px) var(--sp-3, 12px);
		border-bottom: 1px solid var(--line);
		background: rgba(3, 10, 8, 0.55);
	}
	.field-identity {
		min-width: 0;
	}
	.field-heading {
		display: flex;
		align-items: center;
		gap: var(--sp-2, 8px);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 13px;
		line-height: 1.2;
		font-weight: 600;
		letter-spacing: 0.045em;
		color: var(--phosphor);
	}
	.field-subline {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 4px;
		font-size: 8px;
		letter-spacing: 0.06em;
		color: var(--text-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sub-sep {
		width: 1px;
		height: 8px;
		background: var(--line);
	}
	.field-actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 0 0 auto;
	}
	.field-actions .btn {
		min-height: 28px;
		padding: 3px 9px;
		font-size: 8px;
	}
	.runtime-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 8px;
		border: 1px solid rgba(231, 194, 118, 0.3);
		color: var(--signal-amber);
		font-size: 8px;
		letter-spacing: 0.06em;
	}
	.runtime-chip i {
		width: 4px;
		height: 4px;
		background: currentColor;
	}
	.layer-jump {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		border: 1px solid var(--line);
		padding: 0 7px;
		color: var(--text-faint);
		font-size: 7px;
		letter-spacing: 0.08em;
	}
	.layer-jump::after {
		content: '▾';
		font-size: 9px;
		color: var(--text-faint);
		margin-left: 1px;
	}
	.layer-jump select {
		appearance: none;
		background: transparent;
		border: 0;
		color: var(--phosphor-mid);
		font-size: 9px;
		padding: 0 2px;
		outline: none;
		cursor: var(--cursor-pointer);
	}

	.field-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overflow-x: hidden;
		cursor: var(--cursor-app);
		position: relative;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		background-image:
			linear-gradient(90deg, transparent calc(var(--gutter) - 1px), var(--line-faint) calc(var(--gutter) - 1px), var(--line-faint) var(--gutter), transparent var(--gutter)),
			radial-gradient(circle at 1px 1px, rgba(124, 243, 225, 0.024) 1px, transparent 1px);
		background-size:
			100% 100%,
			12px 12px;
	}
	.field-scroll:focus {
		outline: none;
	}
	.field-scroll:focus-visible {
		box-shadow: inset 0 0 0 1px var(--line-strong);
	}
	.field-dragging {
		cursor: grabbing;
	}
	.field-canvas {
		position: relative;
		width: 100%;
		outline: none;
	}
	.neuron-row {
		position: absolute;
		left: 0;
		right: 0;
		height: var(--row-h);
		display: grid;
		grid-template-columns: var(--gutter) repeat(16, minmax(0, 1fr));
		align-items: center;
	}
	.neuron-row:hover {
		background: rgba(124, 243, 225, 0.016);
	}
	.neuron-row.layer-start {
		border-top: 1px solid rgba(124, 243, 225, 0.1);
	}
	.row-id {
		height: 100%;
		display: flex;
		align-items: center;
		gap: 5px;
		padding-right: 9px;
		color: var(--text-faint);
		font-size: 9px;
		letter-spacing: 0.03em;
		user-select: none;
		white-space: nowrap;
	}
	.row-number {
		min-width: 33px;
		text-align: right;
	}
	.layer-tag {
		color: var(--phosphor-dim);
		font-size: 7px;
		border-left: 1px solid var(--line);
		padding-left: 5px;
	}
	.neuron {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		height: calc(var(--row-h) - 2px);
		width: 100%;
		min-width: 0;
		color: var(--text-dim);
		font-size: calc(clamp(10px, 0.9vw, 13px) + var(--vibe-size, 0px));
		font-weight: var(--vibe-weight, 400);
		filter: brightness(var(--vibe-light, 1));
		text-shadow:
			0 0 calc(var(--vibe-glow, 0) * 6px) color-mix(in srgb, currentColor 34%, transparent),
			0 0 calc(var(--vibe-glow, 0) * 12px) color-mix(in srgb, currentColor 11%, transparent);
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.01em;
		line-height: 1;
		text-align: center;
		transition:
			color 80ms linear,
			background 80ms linear,
			transform 100ms steps(2, end);
	}
	.neuron.group-edge {
		box-shadow: inset 1px 0 0 rgba(124, 243, 225, 0.035);
	}
	.neuron:hover {
		background: rgba(124, 243, 225, 0.07);
		color: var(--phosphor);
	}
	.neuron.selected {
		color: var(--phosphor-strong);
		background: rgba(124, 243, 225, 0.16);
		transform: translateY(-1px);
		box-shadow: inset 0 0 0 1px rgba(124, 243, 225, 0.26);
		z-index: 1;
	}
	.neuron.st-dread {
		color: var(--signal-red);
	}
	.neuron.st-woe {
		color: var(--signal-amber);
	}
	.neuron.st-malice {
		color: var(--signal-red-dim);
		opacity: 0.35;
		text-decoration: line-through;
		text-decoration-thickness: 1px;
	}
	.neuron.st-frolic {
		color: var(--signal-green);
	}
	.neuron.st-dread.selected,
	.neuron.st-woe.selected,
	.neuron.st-frolic.selected {
		background: color-mix(in srgb, currentColor 13%, transparent);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 60%, transparent);
	}
	.neuron.st-malice.selected {
		opacity: 0.8;
		background: rgba(242, 123, 118, 0.12);
		box-shadow: inset 0 0 0 1px rgba(242, 123, 118, 0.45);
	}
	.neuron.has-override::after {
		content: '';
		position: absolute;
		top: 4px;
		right: 5px;
		width: 3px;
		height: 3px;
		background: var(--signal-green);
	}
	.neuron.focus-cell {
		outline: 1px dashed var(--phosphor);
		outline-offset: -3px;
	}
	.neuron.malice-hit {
		animation: neuron-collapse 460ms steps(5, end);
	}
	@keyframes neuron-collapse {
		0% {
			transform: scale(1);
			color: var(--phosphor);
			background: rgba(242, 123, 118, 0.32);
			opacity: 1;
		}
		35% {
			transform: scaleY(0.2) translateY(4px);
			opacity: 0.3;
		}
		100% {
			transform: scale(1);
			opacity: 0.35;
		}
	}

	.selection-wrap {
		position: relative;
		flex: 0 0 auto;
	}
	.selection-bar {
		display: flex;
		align-items: center;
		gap: var(--sp-4, 16px);
		min-height: 42px;
		padding: 6px 12px;
		border: 1px solid var(--line);
		background: rgba(3, 9, 7, 0.68);
	}
	.selection-bar.has-selection {
		border-color: var(--line-strong);
		background:
			linear-gradient(90deg, rgba(124, 243, 225, 0.055), transparent 28%),
			rgba(3, 10, 8, 0.82);
	}
	.sel-empty {
		display: flex;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
		flex: 1;
	}
	.sel-empty-label {
		font-size: 8px;
		letter-spacing: 0.1em;
		color: var(--phosphor-mid);
		white-space: nowrap;
	}
	.sel-hint {
		font-size: 9px;
		letter-spacing: 0.03em;
		color: var(--text-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sel-keys {
		font-size: 8px;
		letter-spacing: 0.04em;
		color: var(--text-faint);
		white-space: nowrap;
	}
	.acceptable-readout {
		display: flex;
		align-items: baseline;
		gap: 5px;
		margin-left: auto;
		font-size: 8px;
		letter-spacing: 0.04em;
		color: var(--text-faint);
		white-space: nowrap;
	}
	.acceptable-readout b {
		font-size: 10px;
		font-weight: 400;
		color: var(--phosphor-mid);
	}
	.sel-leading {
		display: flex;
		align-items: baseline;
		gap: 6px;
		flex: 0 0 auto;
	}
	.sel-count {
		font-family: var(--font-display);
		font-size: 19px;
		font-weight: 600;
		line-height: 1;
		color: var(--phosphor-strong);
	}
	.sel-unit {
		font-size: 7px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
	}
	.sel-range {
		margin-left: 6px;
		max-width: 230px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		border-bottom: 1px dotted var(--line);
		font-size: 9px;
		letter-spacing: 0.04em;
		text-align: left;
		color: var(--phosphor-mid);
	}
	.sel-range:hover {
		color: var(--phosphor);
	}
	.sel-mix {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
		overflow: hidden;
	}
	.mix {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 8px;
		letter-spacing: 0.03em;
		color: var(--text-faint);
		white-space: nowrap;
	}
	.mix i {
		display: inline-block;
		width: 4px;
		height: 4px;
		background: currentColor;
	}
	.mix.dread {
		color: var(--signal-red);
	}
	.mix.woe {
		color: var(--signal-amber);
	}
	.mix.malice {
		color: var(--signal-red-dim);
	}
	.mix.frolic {
		color: var(--signal-green);
	}
	.mix.free {
		color: var(--text-faint);
	}
	.sel-actions {
		display: flex;
		gap: 4px;
		margin-left: auto;
		flex: 0 0 auto;
	}
	.btn.small {
		min-height: 24px;
		padding: 2px 7px;
		font-size: 8px;
	}
	.manifest,
	.override-panel {
		position: absolute;
		right: 0;
		bottom: calc(100% + 6px);
		width: min(540px, 92vw);
		max-height: 260px;
		display: flex;
		flex-direction: column;
		z-index: 30;
		background: #040c09;
		box-shadow: 0 8px 30px rgba(0, 0, 0, 0.55);
	}
	.manifest-head,
	.override-head {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 7px 10px;
		border-bottom: 1px solid var(--line);
	}
	.manifest-sub {
		color: var(--text-faint);
		font-size: 8px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.manifest-close,
	.override-head button {
		margin-left: auto;
		color: var(--text-faint);
		font-size: 14px;
		line-height: 1;
	}
	.manifest-close:hover,
	.override-head button:hover {
		color: var(--phosphor);
	}
	.manifest-list {
		overflow: auto;
		padding: 2px 0;
	}
	.manifest-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		gap: 10px;
		width: 100%;
		padding: 4px 10px;
		font-size: 9px;
		text-align: left;
		color: var(--text-dim);
	}
	.manifest-row:hover {
		background: rgba(124, 243, 225, 0.07);
		color: var(--phosphor);
	}
	.manifest-ref {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.manifest-global,
	.manifest-count {
		font-size: 8px;
		color: var(--text-faint);
	}
	.manifest-count {
		text-align: right;
	}
	.manifest-foot {
		border-top: 1px solid var(--line);
		padding: 5px 10px;
		display: flex;
		justify-content: space-between;
		gap: 10px;
		font-size: 8px;
		color: var(--text-faint);
	}
	.override-panel {
		width: min(420px, 92vw);
		padding-bottom: 8px;
	}
	.override-panel p {
		margin: 8px 10px 6px;
		font-size: 8px;
		line-height: 1.55;
		color: var(--text-faint);
	}
	.override-control {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 10px;
	}
	.override-control input {
		flex: 1;
	}
	.override-value {
		font-size: 12px;
		color: var(--phosphor);
		min-width: 42px;
		text-align: right;
	}
	.override-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 7px 10px 0;
		font-size: 8px;
		color: var(--text-faint);
	}

	.bin-row {
		flex: 0 0 76px;
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--sp-2, 8px);
	}
	.global-bar {
		flex: 0 0 46px;
		display: flex;
		align-items: center;
		gap: var(--sp-3, 12px);
		padding: 6px 12px;
		border: 1px solid var(--line);
		background: rgba(3, 9, 7, 0.55);
	}
	.global-title {
		display: flex;
		flex-direction: column;
		gap: 1px;
		flex: 0 0 auto;
		min-width: 120px;
	}
	.global-key {
		font-size: 7px;
		letter-spacing: 0.1em;
		color: var(--text-faint);
	}
	.global-value {
		font-size: 13px;
		color: var(--phosphor);
		line-height: 1.1;
	}
	.global-slider {
		flex: 1;
		min-width: 100px;
	}
	.global-slider-wrap {
		display: flex;
		align-items: center;
		gap: 7px;
		flex: 1;
		min-width: 100px;
	}
	.global-slider-wrap .global-slider {
		flex: 1;
		min-width: 60px;
	}
	.global-bound {
		font-size: 7px;
		color: var(--text-faint);
		width: 7px;
		text-align: center;
		flex: 0 0 auto;
	}
	.global-readout {
		display: flex;
		align-items: center;
		gap: 10px;
		flex: 0 0 auto;
		font-size: 8px;
		letter-spacing: 0.02em;
		white-space: nowrap;
	}
	.g-dread {
		color: var(--signal-red);
	}
	.g-woe {
		color: var(--signal-amber);
	}
	.g-frolic {
		color: var(--signal-green);
	}
	.g-acceptable {
		color: var(--text-faint);
	}

	.drag-ghost {
		position: fixed;
		left: 0;
		top: 0;
		z-index: 150;
		pointer-events: none;
		min-width: 185px;
		border: 1px solid var(--phosphor);
		background: rgba(3, 12, 10, 0.95);
		padding: 7px 9px;
		box-shadow: 0 0 24px rgba(124, 243, 225, 0.13);
		rotate: -1.3deg;
	}
	.ghost-head {
		display: flex;
		align-items: baseline;
		gap: 6px;
		border-bottom: 1px solid var(--line);
		padding-bottom: 4px;
	}
	.ghost-count {
		font-family: var(--font-display);
		font-size: 15px;
		font-weight: 600;
		color: var(--phosphor-strong);
	}
	.ghost-unit {
		font-size: 7px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
	}
	.ghost-file {
		margin-left: auto;
		font-size: 7px;
		letter-spacing: 0.04em;
		color: var(--signal-green);
		white-space: nowrap;
	}
	.ghost-digits {
		display: flex;
		flex-wrap: wrap;
		gap: 3px;
		margin-top: 6px;
		max-width: 185px;
	}
	.ghost-digits span {
		display: grid;
		place-items: center;
		min-width: 36px;
		height: 18px;
		padding: 0 2px;
		border: 1px solid rgba(124, 243, 225, 0.28);
		color: var(--phosphor);
		font-size: 9px;
	}
	.ghost-digits .ghost-more {
		min-width: 28px;
		color: var(--text-faint);
		border-style: dashed;
	}
	.drop-chip {
		position: fixed;
		z-index: 160;
		display: grid;
		place-items: center;
		min-width: 36px;
		height: 20px;
		padding: 0 2px;
		border: 1px solid var(--phosphor);
		background: #04100d;
		color: var(--phosphor);
		font-size: 9px;
		pointer-events: none;
		animation: chip-drop 520ms cubic-bezier(0.18, 0.72, 0.2, 1) both;
	}
	.drop-chip.dread {
		border-color: var(--signal-red);
		color: var(--signal-red);
	}
	.drop-chip.woe {
		border-color: var(--signal-amber);
		color: var(--signal-amber);
	}
	.drop-chip.malice {
		border-color: var(--signal-red);
		color: var(--signal-red-dim);
	}
	.drop-chip.frolic {
		border-color: var(--signal-green);
		color: var(--signal-green);
	}
	@keyframes chip-drop {
		0% {
			opacity: 1;
			transform: translate(0, 0) scale(1);
		}
		100% {
			opacity: 0;
			transform: translate(var(--dx), var(--dy)) scale(0.55);
		}
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
	:global(body.nr-dragging),
	:global(body.nr-dragging *) {
		cursor: grabbing !important;
	}

	@media (max-width: 1200px) {
		.sel-keys,
		.sel-hint {
			display: none;
		}
		.global-readout {
			gap: 7px;
			font-size: 7px;
		}
		.g-acceptable {
			display: none;
		}
		.sel-mix {
			gap: 7px;
		}
		.mix {
			font-size: 7px;
		}
	}
	@media (max-width: 900px) {
		.field-subline {
			display: none;
		}
		.field-actions .btn {
			font-size: 7px;
		}
		.layer-jump {
			padding: 0 4px;
		}
		.layer-jump > span {
			display: none;
		}
		.field-toolbar {
			gap: 8px;
			padding: 7px 9px;
		}
		.selection-bar {
			min-height: 40px;
			gap: 8px;
			padding: 5px 9px;
		}
		.sel-mix {
			display: none;
		}
		.sel-range {
			max-width: 150px;
		}
		.global-bar {
			gap: 8px;
			padding: 5px 9px;
		}
		.global-title {
			min-width: 92px;
		}
		.global-readout {
			display: none;
		}
		.bin-row {
			flex-basis: 74px;
		}
	}
	@media (max-width: 700px) {
		.field-actions .btn {
			display: none;
		}
		.layer-jump {
			min-height: 28px;
		}
		.field-scroll {
			overflow-x: auto;
		}
		.field-canvas,
		.neuron-row {
			min-width: 680px;
		}
		.sel-count {
			font-size: 16px;
		}
		.sel-range {
			max-width: 130px;
			font-size: 8px;
		}
		.sel-actions .btn:first-child {
			display: none;
		}
		.acceptable-readout {
			font-size: 7px;
		}
		.global-title {
			min-width: 78px;
		}
		.global-key {
			font-size: 6px;
		}
		.bin-row {
			flex-basis: 70px;
		}
	}
</style>
