<script lang="ts">
	import { onMount } from 'svelte';
	import { MODEL_SPEC } from '#lib/core/constants';
	import { formatBytes } from '#lib/inference/modelCache';
	import { app } from '#lib/state/app.svelte';
	import { model } from '#lib/state/model.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { vibe } from '#lib/state/vibe.svelte';
	import { closeOnBackdrop } from '#lib/utils/backdrop';
	import { i18n } from '#lib/i18n/i18n.svelte';

	let confirmClear = $state(false);
	let confirmRelease = $state(false);
	let detailsOpen = $state(false);
	let panelEl = $state<HTMLDivElement>();

	onMount(() => {
		void model.refreshStorage();
		panelEl?.focus();
	});

	const loading = $derived(model.isLoading);
	const progressPercent = $derived(Math.round(model.progressRatio * 100));
	const runtimeBytes = $derived((model.runtime?.weightsBytes ?? 0) + (model.runtime?.kvCacheBytes ?? 0));
	const canInitialize = $derived(!!model.cache?.exists || model.webgpuAvailable !== false);

	function initialize() {
		void (async () => {
			await vibe.pause();
			await model.initialize(!model.cache?.exists);
			vibe.resume();
		})();
	}

	function doClear() {
		confirmClear = false;
		void (async () => {
			await vibe.pause();
			await model.clearCache();
		})();
	}

	function doRelease() {
		confirmRelease = false;
		void (async () => {
			await vibe.pause();
			await model.releaseRuntime();
		})();
	}

	function close() {
		app.closeOverlay();
	}
</script>

<div class="overlay-backdrop" use:closeOnBackdrop={close}>
	<div class="overlay model-panel" bind:this={panelEl} tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="model-title">
		<div class="overlay-head">
			<div>
				<div class="overlay-sub">{i18n.t('SYSTEM // LOCAL COMPUTE DIVISION')}</div>
				<div class="overlay-title" id="model-title">{i18n.t('MODEL & RUNTIME CONTROL')}</div>
			</div>
			<span class="head-state" class:online={model.isReady} class:fault={model.status === 'unsupported' || model.status === 'error'}>
				<i></i>{model.isReady ? i18n.t('ONLINE') : i18n.t(model.status.toUpperCase())}
			</span>
			<button type="button" class="overlay-close" aria-label={i18n.t('Close system panel')} onclick={close}>×</button>
		</div>

		<div class="panel-body">
			{#if loading}
				<div class="progress-block">
					<div class="pb-top"><span>{model.progressLabel}</span><span>{progressPercent}%</span></div>
					<div class="progress-bar"><span style={`width:${progressPercent}%`}></span></div>
					<div class="pb-sub">
						<span>{model.progress?.received ? formatBytes(model.progress.received) : 'PREPARING'}</span>
						<span>{model.status === 'downloading' ? 'DOWNLOADING ONCE · CACHED LOCALLY' : 'LOCAL INITIALIZATION'}</span>
					</div>
				</div>
			{/if}

			{#if model.error}
				<div class="fault-block">
					<div class="fb-head">{i18n.t('RUNTIME FAULT')}</div>
					<p>{model.error}</p>
					{#if model.status === 'unsupported'}
						<ul>
							<li>{i18n.t('Confirm the browser is Chrome or Edge 113+.')}</li>
							<li>{i18n.t('Confirm hardware acceleration is enabled in browser settings.')}</li>
							<li>{i18n.t('Check chrome://gpu for a hardware WebGPU status.')}</li>
						</ul>
					{/if}
				</div>
			{/if}

			<div class="panel-grid">
				<section class="tech-panel panel-card">
					<h3 class="section-title">{i18n.t('MODEL ARTIFACT')}</h3>
					<dl class="kv">
						<dt>{i18n.t('REGISTRY')}</dt><dd>{MODEL_SPEC.id}</dd>
						<dt>{i18n.t('PARAMETERS')}</dt><dd>{MODEL_SPEC.parameters}</dd>
						<dt>{i18n.t('QUANTIZATION')}</dt><dd>{MODEL_SPEC.quant} / GGUF</dd>
						<dt>{i18n.t('SOURCE')}</dt><dd>{MODEL_SPEC.repo}</dd>
						<dt>{i18n.t('REVISION')}</dt><dd class="mono-wrap">{MODEL_SPEC.revision}</dd>
						<dt>{i18n.t('FILE')}</dt><dd>{MODEL_SPEC.file}</dd>
						<dt>{i18n.t('FILE SIZE')}</dt><dd>{formatBytes(model.runtime?.fileBytes ?? MODEL_SPEC.bytes)}</dd>
						<dt>{i18n.t('SHA-256')}</dt><dd class="mono-wrap hash">{MODEL_SPEC.sha256}</dd>
						<dt>{i18n.t('LAYERS')}</dt><dd>{MODEL_SPEC.layers} / MLP {i18n.t('NEURONS')} {MODEL_SPEC.neuronsPerLayer.toLocaleString()} {i18n.t('EACH')}</dd>
						<dt>{i18n.t('CONTEXT')}</dt><dd>{MODEL_SPEC.runtimeContext.toLocaleString()} {i18n.t('WORKING')} / {MODEL_SPEC.trainedContext.toLocaleString()} {i18n.t('TRAINED')}</dd>
					</dl>
					<div class="artifact-note">
						{i18n.t('Weights are downloaded directly from the public artifact source and cached in this browser. The application has no backend and never transmits inference data.')}
					</div>
				</section>

				<section class="tech-panel panel-card">
					<h3 class="section-title">{i18n.t('LOCAL DEVICE')}</h3>
					<dl class="kv">
						<dt>{i18n.t('WEBGPU')}</dt><dd class:native={model.webgpuAvailable}>{model.webgpuAvailable === null ? i18n.t('PROBING') : model.webgpuAvailable ? i18n.t('AVAILABLE') : i18n.t('UNAVAILABLE')}</dd>
						<dt>{i18n.t('ADAPTER')}</dt><dd>{model.runtime?.adapter.vendor ?? '—'} / {model.runtime?.adapter.architecture ?? '—'}</dd>
						<dt>{i18n.t('DEVICE NAME')}</dt><dd>{model.runtime?.adapter.description || model.runtime?.adapter.device || '—'}</dd>
						<dt>{i18n.t('BACKEND')}</dt><dd>WEBGPU COMPUTE</dd>
						<dt>{i18n.t('MAX BUFFER')}</dt><dd>{model.runtime ? formatBytes(model.runtime.maxBufferSize) : '—'}</dd>
						<dt>{i18n.t('MAX BINDING')}</dt><dd>{model.runtime ? formatBytes(model.runtime.maxStorageBufferBindingSize) : '—'}</dd>
						<dt>{i18n.t('WEIGHTS GPU')}</dt><dd>{model.runtime ? formatBytes(model.runtime.weightsBytes) : '—'}</dd>
						<dt>{i18n.t('KV CACHE')}</dt><dd>{model.runtime ? formatBytes(model.runtime.kvCacheBytes) : '—'}</dd>
						<dt>{i18n.t('TOTAL RESIDENT')}</dt><dd class="phosphor">{model.runtime ? formatBytes(runtimeBytes) : i18n.t('GPU RELEASED')}</dd>
					</dl>
					<div class="artifact-note">
						{i18n.t('Neuron multipliers are applied to real MLP activations during local inference. No part of the model is forked or duplicated when a recipe is saved.')}
					</div>
				</section>

				<section class="tech-panel panel-card">
					<h3 class="section-title">{i18n.t('LOCAL CACHE')}</h3>
					<dl class="kv">
						<dt>{i18n.t('OPFS FILE')}</dt><dd>{model.cache?.exists ? i18n.t('PRESENT') : i18n.t('NOT FOUND')}</dd>
						<dt>{i18n.t('CACHED BYTES')}</dt><dd>{model.cache?.exists ? formatBytes(model.cache.bytes) : '0 B'}</dd>
						<dt>{i18n.t('PERSISTENCE')}</dt><dd>{model.persisted === null ? i18n.t('UNKNOWN') : model.persisted ? i18n.t('GRANTED') : i18n.t('BEST EFFORT')}</dd>
						<dt>{i18n.t('STORAGE USAGE')}</dt><dd>{formatBytes(model.storageUsage)} {model.storageQuota ? `/ ${formatBytes(model.storageQuota)}` : ''}</dd>
						<dt>{i18n.t('RECIPES')}</dt><dd>INDEXEDDB · {recipe.saved.length} {i18n.t('SAVED')}</dd>
					</dl>
					<div class="inline-actions">
						<button type="button" class="btn small" onclick={() => model.requestPersistence()} disabled={model.persisted === true}>
							{i18n.t('REQUEST PERSISTENCE')}
						</button>
						<button type="button" class="btn small quiet" onclick={() => void model.refreshStorage()}>{i18n.t('REFRESH')}</button>
					</div>
				</section>

				<section class="tech-panel panel-card">
					<h3 class="section-title">{i18n.t('OPERATOR CONTROLS')}</h3>
					<div class="control-list">
						{#if model.isReady}
							<div class="control-row">
								<div><b>{i18n.t('RELEASE GPU MEMORY')}</b><span>{i18n.t('Keep cached weights; free device buffers until remount.')}</span></div>
								{#if confirmRelease}
									<div class="confirm-actions">
										<button type="button" class="btn small danger" onclick={doRelease}>{i18n.t('CONFIRM')}</button>
										<button type="button" class="btn small quiet" onclick={() => (confirmRelease = false)}>{i18n.t('CANCEL')}</button>
									</div>
								{:else}
									<button type="button" class="btn small" onclick={() => (confirmRelease = true)} disabled={loading}>{i18n.t('RELEASE')}</button>
								{/if}
							</div>
						{:else}
							<div class="control-row">
								<div>
									<b>{model.cache?.exists ? i18n.t('CACHED MODEL PRESENT') : i18n.t('MODEL NOT DOWNLOADED')}</b>
									<span>{model.cache?.exists ? i18n.t('Mount the local copy without downloading.') : i18n.t('One-time download; cached for future sessions.')}</span>
								</div>
								<button type="button" class="btn small primary" onclick={initialize} disabled={loading || !canInitialize}>
									{model.cache?.exists ? i18n.t('MOUNT') : i18n.t('DOWNLOAD')}
								</button>
							</div>
						{/if}
						<div class="control-row">
							<div><b>{i18n.t('CLEAR CACHED WEIGHTS')}</b><span>{i18n.t('Delete the local GGUF file. Recipes are preserved.')}</span></div>
							{#if confirmClear}
								<div class="confirm-actions">
									<button type="button" class="btn small danger" onclick={doClear}>{i18n.t('CLEAR')}</button>
									<button type="button" class="btn small quiet" onclick={() => (confirmClear = false)}>{i18n.t('CANCEL')}</button>
								</div>
							{:else}
								<button type="button" class="btn small danger" onclick={() => (confirmClear = true)} disabled={loading || !model.cache?.exists}>{i18n.t('CLEAR')}</button>
							{/if}
						</div>
						<div class="control-row">
							<div><b>{i18n.t('RECIPE STORAGE')}</b><span>{i18n.t('Open the local recipe archive and share/import codes.')}</span></div>
							<button type="button" class="btn small" onclick={() => app.openOverlay('recipes')}>{i18n.t('OPEN')}</button>
						</div>
					</div>
					<button type="button" class="detail-toggle" onclick={() => (detailsOpen = !detailsOpen)}>
						{detailsOpen ? i18n.t('HIDE') : i18n.t('SHOW')} {i18n.t('ENGINE NOTES')}
					</button>
					{#if detailsOpen}
						<div class="engine-notes">
							<p>
								{i18n.t('Inference is a custom WebGPU transformer implementation. Q4_0/Q4_1/Q8_0 weights are repacked into a local GPU layout without lossy re-quantization. MLP activation interventions happen after the SwiGLU gate/up product and before down_projection.')}
							</p>
							<p>
								{i18n.t('The KV cache uses packed half precision. One quantized copy of the weights is held for both baseline and edited runs. Runtime context is capped at {value} tokens for memory safety on low-end devices.', { value: MODEL_SPEC.runtimeContext.toLocaleString() })}
							</p>
						</div>
					{/if}
				</section>
			</div>

			<div class="panel-foot">
				<span>{i18n.t('NOTE: DEVICE PERFORMANCE AND GPU MEMORY LIMITS ARE DEVICE-SPECIFIC.')}</span>
				<span>{i18n.t('LOCAL ONLY / NO ACCOUNT / NO TELEMETRY')}</span>
			</div>
		</div>
	</div>
</div>

<style>
	.model-panel {
		width: min(1040px, 100%);
	}
	.model-panel:focus {
		outline: none;
	}
	.head-state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--line);
		padding: 3px 7px;
		font-size: 8px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
		text-transform: uppercase;
	}
	.head-state i {
		width: 5px;
		height: 5px;
		background: currentColor;
	}
	.head-state.online {
		color: var(--signal-green);
		border-color: rgba(155, 246, 180, 0.28);
	}
	.head-state.fault {
		color: var(--signal-red);
		border-color: rgba(242, 123, 118, 0.28);
	}
	.panel-body {
		padding: 14px;
	}
	.progress-block {
		border: 1px solid var(--line);
		padding: 9px 10px;
		margin-bottom: 10px;
	}
	.pb-top,
	.pb-sub {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		font-size: 8px;
		letter-spacing: 0.05em;
		color: var(--phosphor-mid);
		text-transform: uppercase;
	}
	.pb-top {
		margin-bottom: 5px;
	}
	.pb-sub {
		color: var(--text-faint);
		margin-top: 5px;
	}
	.fault-block {
		border: 1px solid rgba(242, 123, 118, 0.32);
		background: rgba(35, 10, 9, 0.2);
		padding: 10px;
		margin-bottom: 10px;
	}
	.fb-head {
		font-size: 9px;
		letter-spacing: 0.12em;
		color: var(--signal-red);
	}
	.fault-block p {
		margin: 5px 0;
		font-size: 10px;
		line-height: 1.6;
		color: var(--text-dim);
	}
	.fault-block ul {
		margin: 4px 0;
		padding-left: 17px;
		font-size: 9px;
		color: var(--text-faint);
		line-height: 1.7;
	}
	.panel-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 7px;
	}
	.panel-card {
		padding: 10px 11px;
		min-width: 0;
	}
	.panel-card .section-title {
		margin-bottom: 9px;
	}
	.kv {
		grid-template-columns: 84px minmax(0, 1fr);
		font-size: 9px;
		line-height: 1.55;
		gap: 3px 8px;
	}
	.kv dt {
		font-size: 7px;
		letter-spacing: 0.08em;
	}
	.kv dd {
		font-size: 9px;
	}
	.hash {
		font-size: 8px;
		color: var(--text-dim);
	}
	.native {
		color: var(--signal-green);
	}
	.artifact-note {
		border-top: 1px solid var(--line-faint);
		margin-top: 9px;
		padding-top: 7px;
		font-size: 8px;
		line-height: 1.6;
		color: var(--text-faint);
	}
	.inline-actions {
		display: flex;
		gap: 5px;
		margin-top: 9px;
	}
	.control-list {
		display: flex;
		flex-direction: column;
	}
	.control-row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 0;
		border-bottom: 1px solid var(--line-faint);
	}
	.control-row:last-child {
		border-bottom: 0;
	}
	.control-row > div {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}
	.control-row b {
		font-size: 8px;
		font-weight: 500;
		letter-spacing: 0.07em;
		color: var(--text-dim);
	}
	.control-row span {
		font-size: 8px;
		line-height: 1.45;
		color: var(--text-faint);
	}
	.confirm-actions {
		display: flex;
		flex-direction: row;
		gap: 4px;
		flex: 0 0 auto;
	}
	.detail-toggle {
		margin-top: 8px;
		font-size: 7px;
		letter-spacing: 0.08em;
		color: var(--phosphor-faint);
	}
	.detail-toggle:hover {
		color: var(--phosphor-mid);
	}
	.engine-notes {
		margin-top: 8px;
		padding-top: 7px;
		border-top: 1px solid var(--line-faint);
	}
	.engine-notes p {
		margin: 0 0 6px;
		font-size: 8px;
		line-height: 1.6;
		color: var(--text-faint);
	}
	.panel-foot {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		border-top: 1px solid var(--line-faint);
		margin-top: 11px;
		padding-top: 7px;
		font-size: 7px;
		letter-spacing: 0.05em;
		color: var(--text-faint);
	}
	@media (max-width: 820px) {
		.panel-grid {
			grid-template-columns: 1fr;
		}
		.panel-foot {
			flex-direction: column;
		}
	}
</style>
