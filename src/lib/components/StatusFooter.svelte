<script lang="ts">
	import { MODEL_SPEC } from '#lib/core/constants';
	import { recipeDesignation } from '#lib/core/designation';
	import { app } from '#lib/state/app.svelte';
	import { model } from '#lib/state/model.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { chat } from '#lib/state/chat.svelte';
	import { benchmark } from '#lib/state/benchmark.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';

	const designation = $derived(
		recipeDesignation({
			name: recipe.name,
			filed: recipe.counts.filed,
			dread: recipe.counts.dread,
			woe: recipe.counts.woe,
			malice: recipe.counts.malice,
			frolic: recipe.counts.frolic,
			bins: recipe.bins,
			intensity: recipe.intensity
		})
	);

	const liveSpeed = $derived.by(() => {
		if (chat.streaming && chat.lastStats) return chat.lastStats.tokensPerSecond;
		if (chat.lastStats && app.screen === 'chat') return chat.lastStats.tokensPerSecond;
		if (benchmark.running) return null;
		return null;
	});

	const statusLine = $derived.by(() => {
		if (chat.streaming) {
			return chat.prefillTotal && chat.prefillDone < chat.prefillTotal
				? i18n.t('GENERATING // PREFILL {done}/{total}', { done: chat.prefillDone, total: chat.prefillTotal })
				: i18n.t('GENERATING // TOKENS');
		}
		if (benchmark.running) return i18n.t('BENCHMARK // {label}', { label: benchmark.currentLabel });
		if (model.status === 'downloading') {
			return i18n.t('MODEL DOWNLOAD // {value}%', { value: Math.round(model.progressRatio * 100) });
		}
		if (model.status === 'initializing') return model.progressLabel;
		if (model.status === 'unsupported') return i18n.t('RUNTIME UNSUPPORTED // REGISTRY FUNCTIONS ONLY');
		if (model.status === 'ready') return i18n.t('ALL LOCAL // NO REMOTE LINK');
		return i18n.t('RUNTIME OFFLINE // RECIPES REMAIN LOCAL');
	});

	const toastLine = $derived.by(() => {
		if (!app.toast) return null;
		const tag =
			app.toast.tone === 'error'
				? `[ ${i18n.t('FAULT')} ]`
				: app.toast.tone === 'warn'
					? `[ ${i18n.t('NOTICE')} ]`
					: app.toast.tone === 'info'
						? `[ ${i18n.t('LOCAL')} ]`
						: `[ ${i18n.t('OK')} ]`;
		return { tag, message: app.toast.message, tone: app.toast.tone };
	});
</script>

<footer class="status-footer">
	<div class="footer-main">
		<div class="foot-left">
			<span class="blocks" aria-hidden="true">
				<span></span><span></span><span></span><span class="off"></span>
			</span>
			<span class="foot-item">
				<span class="foot-key">{i18n.t('MODEL')}</span>
				<span class:ok={model.isReady} class:amber-text={model.isLoading} class:bad={model.status === 'error' || model.status === 'unsupported'}>
					{model.isReady ? i18n.t('LOADED') : model.isLoading ? i18n.t('MOUNTING') : i18n.t('OFFLINE')}
				</span>
			</span>
			<span class="foot-sep"></span>
			<span class="foot-item">
				<span class="foot-key">{i18n.t('RECIPE')}</span>
				<span>{designation}</span>
				<span class="foot-mini">/ {i18n.t('{count} FILED', { count: recipe.counts.filed })}</span>
			</span>
			<span class="foot-sep hide-narrow"></span>
			<span class="foot-item hide-narrow">
				<span class="foot-key">{i18n.t('EFFECT')}</span>
				<span>{recipe.isEmpty ? '1.000×' : `${recipe.fieldEffect.toFixed(3)}×`}</span>
			</span>
			{#if liveSpeed !== null}
				<span class="foot-sep"></span>
				<span class="foot-item">
					<span class="foot-key">GEN</span>
					<span>{liveSpeed.toFixed(1)} T/S</span>
				</span>
			{/if}
		</div>

		<div class="foot-status" aria-live="polite">
			{#if toastLine}
				<span class="foot-toast {toastLine.tone}" title={toastLine.message}>
					<span class="toast-tag">{toastLine.tag}</span>
					{toastLine.message}
				</span>
			{:else}
				<span class="msg">{statusLine}</span>
			{/if}
		</div>

		<div class="foot-right">
			<span class="foot-item hide-narrow">
				<span class="foot-key">{i18n.t('CTX')}</span>
				<span>{MODEL_SPEC.runtimeContext.toLocaleString()}</span>
			</span>
			<span class="foot-sep hide-narrow"></span>
			<span class="foot-clock">{app.dateStamp} <span>{app.clock}</span></span>
		</div>
	</div>
	<div class="footer-disclaimer">
		<span>{i18n.t('UNOFFICIAL FAN PROJECT · NOT AFFILIATED WITH THE SEVERANCE TV SERIES')}</span>
		<span class="foot-hints">{i18n.t('1–3 NAV')}</span>
	</div>
</footer>

<style>
	.status-footer {
		flex: 0 0 var(--footer-h);
		min-height: var(--footer-h);
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 3px;
		border-top: 1px solid var(--line);
		margin-top: 4px;
		padding-top: 4px;
		font-size: 9px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-faint);
		overflow: hidden;
	}
	.footer-main {
		display: grid;
		grid-template-columns: auto minmax(120px, 1fr) auto;
		align-items: center;
		gap: 16px;
		min-width: 0;
	}
	.footer-disclaimer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		border-top: 1px solid var(--line-faint);
		padding-top: 2px;
		font-size: 7px;
		line-height: 1.2;
		letter-spacing: 0.04em;
		color: var(--text-faint);
		white-space: nowrap;
		overflow: hidden;
	}
	.footer-disclaimer > span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.foot-left,
	.foot-right {
		display: flex;
		align-items: center;
		gap: 10px;
		white-space: nowrap;
	}
	.blocks {
		display: inline-flex;
		gap: 3px;
		margin-right: 3px;
	}
	.blocks span {
		width: 8px;
		height: 9px;
		background: var(--phosphor-mid);
		opacity: 0.7;
	}
	.blocks span:nth-child(2) {
		opacity: 0.5;
	}
	.blocks span:nth-child(3) {
		opacity: 0.3;
	}
	.blocks span.off {
		background: transparent;
		border: 1px solid var(--phosphor-faint);
		opacity: 1;
	}
	.foot-item {
		display: inline-flex;
		gap: 6px;
		align-items: baseline;
	}
	.foot-key {
		color: var(--text-faint);
		font-size: 8px;
	}
	.foot-mini {
		color: var(--text-faint);
		font-size: 8px;
	}
	.foot-sep {
		width: 1px;
		height: 10px;
		background: var(--line-faint);
	}
	.foot-status {
		min-width: 0;
		text-align: center;
		color: var(--phosphor-dim);
		overflow: hidden;
	}
	.msg {
		display: inline-block;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.foot-toast {
		display: inline-flex;
		gap: 6px;
		align-items: baseline;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--phosphor);
		animation: footer-flash 180ms steps(2);
	}
	.foot-toast.warn {
		color: var(--signal-amber);
	}
	.foot-toast.error {
		color: var(--signal-red);
	}
	.foot-toast.info {
		color: var(--signal-green);
	}
	.toast-tag {
		font-size: 8px;
		opacity: 0.8;
	}
	@keyframes footer-flash {
		from {
			opacity: 0.2;
		}
		to {
			opacity: 1;
		}
	}
	.foot-hints {
		color: var(--text-faint);
		font-size: 7px;
	}
	.foot-clock {
		color: var(--text-dim);
		margin-left: 4px;
	}
	.foot-clock span {
		color: var(--phosphor-mid);
	}
	.ok {
		color: var(--signal-green);
	}
	.amber-text {
		color: var(--signal-amber);
	}
	.bad {
		color: var(--signal-red);
	}
	@media (max-width: 1250px) {
		.hide-narrow {
			display: none;
		}
	}
	@media (max-width: 900px) {
		.footer-main {
			grid-template-columns: 1fr auto;
		}
		.foot-status {
			display: none;
		}
		.footer-disclaimer {
			font-size: 6px;
		}
		.foot-hints {
			display: none;
		}
		.foot-clock {
			font-size: 8px;
		}
	}
</style>
