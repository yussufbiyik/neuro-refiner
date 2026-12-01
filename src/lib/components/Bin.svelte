<script lang="ts">
	import type { BinDescriptor } from '#lib/core/constants';
	import { i18n } from '#lib/i18n/i18n.svelte';

	interface Props {
		bin: BinDescriptor;
		count: number;
		multiplier: number;
		hovered?: boolean;
		flash?: boolean;
		dragActive?: boolean;
	}

	let { bin, count, multiplier, hovered = false, flash = false, dragActive = false }: Props = $props();

	const suppressed = $derived(Math.round((1 - multiplier) * 100));
	const isMalice = $derived(bin.id === 'malice');
	const isFrolic = $derived(bin.id === 'frolic');
	const meterWidth = $derived(Math.min(100, multiplier * 100));
	const binLabel = $derived(i18n.t(bin.label));
	const shortcutKey = $derived(
		i18n.lang === 'tr'
			? bin.id === 'malice'
				? 'K'
				: bin.id === 'dread'
					? 'D'
					: bin.id === 'woe'
						? 'E'
						: 'Ş'
			: bin.key
	);
	const effectLabel = $derived(
		isMalice
			? i18n.t('FIXED SUPPRESSION')
			: isFrolic
				? i18n.t('FIXED AMPLIFICATION')
				: i18n.t('{value}% SUPPRESSED', { value: suppressed })
	);
</script>

<section
	class="bin"
	class:hovered
	class:flash
	class:drag-active={dragActive}
	class:malice-bin={isMalice}
	class:frolic-bin={isFrolic}
	style={`--bin-color:${bin.color};--effect:${meterWidth}%`}
	data-bin={bin.id}
	role="group"
	aria-label={`${binLabel} ${i18n.t('BIN')}. ${i18n.t('{count} neurons filed. Effective multiplier {value}. Drop a marked block here to file it.', { count, value: multiplier.toFixed(2) })}`}
	title={`${i18n.t(bin.description)} ${i18n.t('Drop a marked block here.')}`}
>
	<div class="bin-main">
		<div class="bin-head">
			<span class="bin-key">[{shortcutKey}]</span>
			<span class="bin-label">{binLabel}</span>
			<span class="bin-count">{count.toString().padStart(6, '0')}</span>
		</div>
		<div class="bin-readout">
			<span class="effect">{multiplier.toFixed(2)}×</span>
			<span class="effect-label">{effectLabel}</span>
		</div>
		<div class="bin-meter" aria-hidden="true"><span></span></div>
	</div>
	{#if hovered}
		<div class="release" aria-hidden="true">
			<span>{i18n.t('RELEASE TO FILE')}</span>
			<strong>→ {binLabel}</strong>
		</div>
	{/if}
</section>

<style>
	.bin {
		position: relative;
		display: flex;
		min-width: 0;
		height: 100%;
		border: 1px solid var(--line);
		border-top: 2px solid color-mix(in srgb, var(--bin-color) 64%, transparent);
		background:
			linear-gradient(180deg, color-mix(in srgb, var(--bin-color) 5%, transparent), transparent 70%),
			rgba(3, 9, 7, 0.72);
		cursor: var(--cursor-pointer);
		transition:
			border-color 120ms linear,
			background 120ms linear;
	}
	.bin:hover,
	.bin.hovered {
		border-color: color-mix(in srgb, var(--bin-color) 70%, transparent);
		background:
			linear-gradient(180deg, color-mix(in srgb, var(--bin-color) 12%, transparent), transparent 72%),
			rgba(3, 11, 8, 0.86);
	}
	.bin.hovered {
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--bin-color) 34%, transparent);
	}
	.bin.drag-active {
		border-style: dashed;
	}
	.bin.malice-bin {
		background:
			repeating-linear-gradient(-45deg, rgba(242, 123, 118, 0.055) 0 1px, transparent 1px 8px),
			rgba(5, 8, 6, 0.72);
	}
	.bin.frolic-bin {
		background:
			linear-gradient(180deg, rgba(155, 246, 180, 0.09), transparent 76%),
			rgba(3, 10, 7, 0.72);
	}
	.bin.flash {
		animation: bin-receive 420ms steps(4, end);
	}
	@keyframes bin-receive {
		0% {
			background-color: color-mix(in srgb, var(--bin-color) 24%, transparent);
		}
		100% {
			background-color: transparent;
		}
	}

	.bin-main {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		width: 100%;
		padding: 10px 12px 9px;
		min-height: 0;
	}
	.bin-head {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}
	.bin-key {
		font-size: 9px;
		color: var(--text-faint);
		letter-spacing: 0.04em;
	}
	.bin-label {
		font-family: var(--font-display);
		font-size: clamp(13px, 1.25vw, 18px);
		font-weight: 600;
		letter-spacing: 0.045em;
		color: var(--bin-color);
		white-space: nowrap;
		line-height: 1;
	}
	.bin-count {
		margin-left: auto;
		font-size: clamp(11px, 1vw, 14px);
		color: var(--bin-color);
		letter-spacing: 0.03em;
		white-space: nowrap;
	}
	.bin-readout {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin-top: 7px;
		min-width: 0;
	}
	.effect {
		font-size: 13px;
		color: var(--bin-color);
		white-space: nowrap;
	}
	.effect-label {
		font-size: 8px;
		letter-spacing: 0.07em;
		color: var(--text-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.bin-meter {
		height: 3px;
		margin-top: 6px;
		background: color-mix(in srgb, var(--bin-color) 10%, transparent);
		overflow: hidden;
	}
	.bin-meter span {
		display: block;
		width: var(--effect);
		height: 100%;
		background: repeating-linear-gradient(
			90deg,
			var(--bin-color) 0 2px,
			transparent 2px 4px
		);
		opacity: 0.7;
		transition: width 100ms linear;
	}
	.bin.malice-bin .bin-meter span {
		background: var(--signal-red);
		opacity: 0.3;
	}
	.bin.frolic-bin .bin-meter span {
		background: var(--signal-green);
		opacity: 0.85;
		box-shadow: 0 0 8px rgba(155, 246, 180, 0.45);
	}
	.release {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 3px;
		background: rgba(2, 8, 6, 0.88);
		color: var(--text-dim);
		font-size: 8px;
		letter-spacing: 0.12em;
		pointer-events: none;
		animation: release-in 100ms steps(2, end);
	}
	.release strong {
		font-family: var(--font-display);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.05em;
		color: var(--bin-color);
	}
	@keyframes release-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}
	@media (max-width: 900px) {
		.bin-main {
			padding: 8px 9px 7px;
		}
		.bin-label {
			font-size: 12px;
		}
		.bin-count {
			font-size: 10px;
		}
		.effect {
			font-size: 11px;
		}
		.effect-label {
			display: none;
		}
	}
	@media (max-width: 520px) {
		.bin-main {
			padding: 6px 7px;
		}
		.bin-key {
			display: none;
		}
		.bin-label {
			font-size: 8.5px;
			letter-spacing: 0.01em;
		}
		.bin-count {
			font-size: 7px;
		}
		.bin-readout {
			margin-top: 4px;
		}
		.effect {
			font-size: 9px;
		}
		.bin-meter {
			margin-top: 4px;
		}
	}
</style>
