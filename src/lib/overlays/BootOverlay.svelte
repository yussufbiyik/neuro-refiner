<script lang="ts">
	import { onMount } from 'svelte';
	import { MODEL_SPEC } from '#lib/core/constants';
	import { formatBytes } from '#lib/inference/modelCache';
	import { app } from '#lib/state/app.svelte';
	import { model } from '#lib/state/model.svelte';
	import LemonMark from '#lib/components/LemonMark.svelte';
	import { closeOnBackdrop } from '#lib/utils/backdrop';
	import { i18n } from '#lib/i18n/i18n.svelte';

	let primaryEl = $state<HTMLButtonElement>();
	let bootStartedAt = Date.now();

	onMount(() => {
		bootStartedAt = Date.now();
		setTimeout(() => primaryEl?.focus(), 80);
	});

	const progressPercent = $derived(Math.round(model.progressRatio * 100));
	const receivedText = $derived.by(() => {
		if (model.progress?.received && model.progress?.total) {
			return `${formatBytes(model.progress.received)} / ${formatBytes(model.progress.total)}`;
		}
		return formatBytes(MODEL_SPEC.bytes);
	});
	const elapsed = $derived.by(() => {
		void app.clock;
		if (!model.isLoading) return '';
		return `// ${Math.max(1, Math.round((Date.now() - bootStartedAt) / 1000))}S ELAPSED`;
	});

	function beginDownload() {
		void model.initialize(true);
	}

	function mountCached() {
		void model.initialize(false);
	}

	function continueWithout() {
		model.dismissBoot();
	}
</script>

<div class="overlay-backdrop boot-backdrop" use:closeOnBackdrop={continueWithout}>
	<div class="boot overlay wide" role="dialog" aria-modal="true" aria-labelledby="boot-title">
		<div class="boot-tape">
			<span>LEMON INDUSTRIES // COGNITIVE SYSTEMS DIVISION</span>
			<span class="tape-mid">NEURO REFINER · LOCAL TERMINAL SOFTWARE · BUILD 0.2.0</span>
			<span>EMPLOYEE C-327</span>
		</div>

		<div class="boot-grid">
			<aside class="boot-brand">
				<div class="boot-logo"><LemonMark width={168} /></div>
				<div class="boot-product">
					<span class="bp-good">NEURO</span>
					<span class="bp-numbers">REFINER</span>
				</div>
				<div class="boot-sub">{i18n.t('A LOCAL EXPERIMENT IN NEURAL SORTING')}</div>
				<div class="boot-compliance">
					<span>{i18n.t('NOT FOR DISTRIBUTION')}</span>
					<span>{i18n.t('NO NETWORK INFERENCE')}</span>
					<span>{i18n.t('WEIGHTS STAY ON DEVICE')}</span>
					<span>{i18n.t('RECIPES NEVER DUPLICATE WEIGHTS')}</span>
				</div>
				<div class="boot-barcode" aria-hidden="true"></div>
				<div class="boot-fine">
					{i18n.t('THIS TERMINAL IS A WORK OF FICTION.')}<br />
					{i18n.t('UNOFFICIAL FAN PROJECT · NOT AFFILIATED WITH THE SEVERANCE TV SERIES.')}
					<br />{i18n.t('DO NOT FILE WHAT YOU CANNOT NAME.')}
				</div>
			</aside>

			<section class="boot-main">
				<div class="boot-heading">
					<span class="boot-index">01</span>
					<div>
						<h1 id="boot-title">{i18n.t('LOCAL RUNTIME INITIALIZATION')}</h1>
						<p>{i18n.t('LOCAL COGNITIVE WORKSTATION / DEVICE-LOCAL PROTOCOL')}</p>
					</div>
					<div class="boot-lang" role="group" aria-label={i18n.t('LANGUAGE')}>
						<button type="button" class:active={i18n.lang === 'en'} aria-pressed={i18n.lang === 'en'} onclick={() => i18n.set('en')}>EN</button>
						<button type="button" class:active={i18n.lang === 'tr'} aria-pressed={i18n.lang === 'tr'} onclick={() => i18n.set('tr')}>TR</button>
					</div>
					<button type="button" class="boot-close" aria-label={i18n.t('Close boot sequence')} onclick={continueWithout}>×</button>
				</div>

				<div class="boot-readout">
					<div class="ro-row"><span>{i18n.t('MODEL ARTIFACT')}</span><b>{MODEL_SPEC.displayName}</b></div>
					<div class="ro-row"><span>{i18n.t('PARAMETERS')}</span><b>361.8M / 32 {i18n.t('LAYERS')} / 2,560 MLP {i18n.t('NEURONS')} {i18n.t('EACH')}</b></div>
					<div class="ro-row"><span>{i18n.t('QUANTIZATION')}</span><b>{MODEL_SPEC.quant} · GGUF · {formatBytes(MODEL_SPEC.bytes)}</b></div>
					<div class="ro-row"><span>{i18n.t('RUNTIME')}</span><b>WEBGPU / {i18n.t('DEVICE-LOCAL')}</b></div>
					<div class="ro-row"><span>{i18n.t('LOCAL CACHE')}</span><b>{model.cache?.exists ? i18n.t('WEIGHTS PRESENT') : i18n.t('EMPTY')}</b></div>
					<div class="ro-row">
						<span>{i18n.t('STATUS')}</span>
						<b class:good={model.isReady} class:bad={model.status === 'unsupported' || model.status === 'error'}>
							{model.status === 'ready'
								? i18n.t('RUNTIME ONLINE')
								: model.status === 'downloading'
									? i18n.t('DOWNLOADING WEIGHTS')
									: model.status === 'initializing'
										? i18n.t('MOUNTING NEURAL FIELD')
										: model.status === 'unsupported'
											? i18n.t('WEBGPU UNAVAILABLE')
											: model.status === 'error'
												? i18n.t('INITIALIZATION FAULT')
												: model.status === 'cached'
													? i18n.t('WEIGHTS IN CACHE')
													: i18n.t('NOT MOUNTED')}
						</b>
					</div>
				</div>

				<p class="boot-copy">
					{i18n.t('This workstation downloads a single language model artifact on first use and caches it locally. All inference, all neuron intervention, and all recipe storage happen on this device. There is no account, no backend, no cloud transcription, and no remote storage. The number field is not decoration: every reading maps to a real MLP neuron in the model.')}
				</p>

				{#if model.status === 'unsupported'}
					<div class="boot-warning">
						<div class="bw-head">{i18n.t('RUNTIME UNAVAILABLE')}</div>
						<p>
							{i18n.t('This browser does not expose WebGPU. The number field, recipe archive, and workstation UI will remain available, but chat and benchmark inference cannot run without it.')}
						</p>
						<ol>
							<li>{i18n.t('Use a recent Chrome or Edge build on a machine with hardware acceleration enabled.')}</li>
							<li>{i18n.t('Check chrome://gpu for hardware-accelerated WebGPU.')}</li>
							<li>{i18n.t('Reload this terminal after enabling accelerated graphics.')}</li>
						</ol>
						{#if model.error}<div class="bw-error">{model.error}</div>{/if}
					</div>
				{:else if model.status === 'error'}
					<div class="boot-warning">
						<div class="bw-head">{i18n.t('INITIALIZATION FAULT')}</div>
						<p>{model.error ?? i18n.t('The local runtime could not be established.')}</p>
						<div class="bw-actions">
							{#if model.cache?.exists}
								<button type="button" class="btn small" onclick={mountCached}>{i18n.t('RETRY CACHE MOUNT')}</button>
							{:else}
								<button type="button" class="btn small" onclick={beginDownload}>{i18n.t('RETRY DOWNLOAD')}</button>
							{/if}
							<button type="button" class="btn small quiet" onclick={() => app.openOverlay('model')}>{i18n.t('SYSTEM DETAILS')}</button>
						</div>
					</div>
				{:else if model.isLoading}
					<div class="boot-progress">
						<div class="bp-head">
							<span>{model.progressLabel}</span>
							<span>{progressPercent}%</span>
						</div>
						<div class="progress-bar"><span style={`width:${progressPercent}%`}></span></div>
						<div class="bp-meta">
							<span>{receivedText}</span>
							<span>{elapsed}</span>
						</div>
						<div class="bp-note">
							{model.status === 'downloading'
								? i18n.t('Keep this terminal open. The download is written directly to local persistent storage.')
								: i18n.t('Compiling compute kernels and uploading quantized weights to the local GPU.')}
						</div>
					</div>
				{:else if model.isReady}
					<div class="boot-success">
						<div class="bs-head"><span class="bs-mark">■</span> {i18n.t('NEURAL FIELD READY')}</div>
						<div class="bs-grid">
							<span>{i18n.t('DEVICE')}</span><b>{model.adapterLabel}</b>
							<span>{i18n.t('CONTEXT')}</span><b>{model.runtime?.context.toLocaleString()} {i18n.t('TOKENS')}</b>
							<span>{i18n.t('WEIGHTS')}</span><b>{formatBytes(model.runtime?.weightsBytes ?? 0)}</b>
							<span>{i18n.t('KV CACHE')}</span><b>{formatBytes(model.runtime?.kvCacheBytes ?? 0)}</b>
							<span>{i18n.t('LOAD')}</span><b>{((model.runtime?.loadMs ?? 0) / 1000).toFixed(2)} S</b>
						</div>
					</div>
				{:else if model.cache?.exists}
					<div class="boot-ready-cache">
						<div class="bs-head"><span class="bs-mark">■</span> {i18n.t('CACHED WEIGHTS VERIFIED')}</div>
						<div class="brc-meta">
							<span>{formatBytes(model.cache.bytes)}</span>
							<span>{MODEL_SPEC.quant}</span>
							<span>SHA {MODEL_SPEC.sha256.slice(0, 12).toUpperCase()}…</span>
						</div>
					</div>
				{:else}
					<div class="boot-download-note">
						<div class="bdn-head">{i18n.t('FIRST MOUNT REQUIRES ONE DOWNLOAD')}</div>
						<div class="bdn-grid">
							<span>{i18n.t('SOURCE')}</span><b>{MODEL_SPEC.repo}</b>
							<span>{i18n.t('ARTIFACT')}</span><b>{MODEL_SPEC.file}</b>
							<span>{i18n.t('SIZE')}</span><b>{formatBytes(MODEL_SPEC.bytes)}</b>
							<span>{i18n.t('STORAGE')}</span><b>OPFS / {i18n.t('LOCAL')}</b>
						</div>
						<p>
							{i18n.t('The artifact is pinned to revision {revision}. Subsequent sessions reuse the cached file and do not download again.', { revision: MODEL_SPEC.revision.slice(0, 12) })}
						</p>
					</div>
				{/if}

				<div class="boot-actions">
					{#if model.isReady}
						<button type="button" class="btn primary boot-primary" bind:this={primaryEl} onclick={() => model.enterWorkstation()}>
							{i18n.t('ENTER WORKSTATION')} →
						</button>
						<button type="button" class="btn ghost" onclick={() => app.openOverlay('model')}>{i18n.t('SYSTEM DETAILS')}</button>
					{:else if model.isLoading}
						<button type="button" class="btn primary boot-primary" bind:this={primaryEl} onclick={continueWithout}>
							{i18n.t('MINIMIZE TO REGISTRY')}
						</button>
						<span class="boot-mini-note">{i18n.t('Initialization continues in the background.')}</span>
					{:else if model.status === 'unsupported'}
						<button type="button" class="btn primary boot-primary" bind:this={primaryEl} onclick={continueWithout}>
							{i18n.t('ENTER REGISTRY ONLY')}
						</button>
						<button type="button" class="btn ghost" onclick={() => app.openOverlay('model')}>{i18n.t('SYSTEM DIAGNOSTICS')}</button>
					{:else if model.cache?.exists}
						<button type="button" class="btn primary boot-primary" bind:this={primaryEl} onclick={mountCached}>
							{i18n.t('MOUNT CACHED MODEL')}
						</button>
						<button type="button" class="btn ghost" onclick={continueWithout}>{i18n.t('CONTINUE WITHOUT RUNTIME')}</button>
					{:else}
						<button type="button" class="btn primary boot-primary" bind:this={primaryEl} onclick={beginDownload}>
							{i18n.t('DOWNLOAD + INITIALIZE')}
						</button>
						<button type="button" class="btn ghost" onclick={continueWithout}>{i18n.t('EXPLORE WITHOUT RUNTIME')}</button>
					{/if}
				</div>

				<div class="boot-foot">
					<span>{i18n.t('NO ACCOUNT · NO TELEMETRY · NO CLOUD INFERENCE')}</span>
					<span>{i18n.t('MODEL')} {MODEL_SPEC.displayName} · {MODEL_SPEC.quant}</span>
				</div>
			</section>
		</div>
	</div>
</div>

<style>
	.boot-backdrop {
		background:
			repeating-linear-gradient(180deg, rgba(0, 0, 0, 0.2) 0 1px, transparent 1px 3px),
			radial-gradient(ellipse at center, rgba(6, 18, 15, 0.9), rgba(1, 4, 3, 0.97));
	}
	.boot {
		width: min(1120px, 100%);
		max-height: min(92dvh, 900px);
		background:
			linear-gradient(180deg, rgba(12, 33, 28, 0.25), transparent 200px),
			#030807;
	}
	.boot-tape {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 5px 14px;
		border-bottom: 1px solid var(--line);
		font-size: 7px;
		letter-spacing: 0.14em;
		color: var(--phosphor-dim);
		text-transform: uppercase;
		white-space: nowrap;
		overflow: hidden;
	}
	.tape-mid {
		color: var(--text-faint);
	}
	.boot-grid {
		display: grid;
		grid-template-columns: 260px minmax(0, 1fr);
		min-height: 600px;
	}
	.boot-brand {
		border-right: 1px solid var(--line);
		padding: 22px 20px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		background:
			repeating-linear-gradient(0deg, transparent 0 5px, rgba(124, 243, 225, 0.018) 5px 6px),
			rgba(2, 8, 6, 0.35);
	}
	.boot-logo {
		color: var(--phosphor);
		margin-bottom: 25px;
	}
	.boot-product {
		display: flex;
		flex-direction: column;
		font-family: var(--font-display);
		font-weight: 700;
		line-height: 0.92;
		letter-spacing: 0.02em;
	}
	.bp-good {
		font-size: 37px;
		color: var(--phosphor);
	}
	.bp-numbers {
		font-size: 27px;
		color: var(--phosphor-mid);
	}
	.boot-sub {
		margin-top: 10px;
		font-size: 8px;
		line-height: 1.6;
		letter-spacing: 0.1em;
		color: var(--text-faint);
		max-width: 175px;
	}
	.boot-compliance {
		display: flex;
		flex-direction: column;
		gap: 5px;
		margin-top: 36px;
		font-size: 7px;
		letter-spacing: 0.1em;
		color: var(--text-faint);
	}
	.boot-compliance span::before {
		content: '■ ';
		color: var(--phosphor-faint);
	}
	.boot-barcode {
		margin-top: auto;
		width: 100%;
		height: 38px;
		background: repeating-linear-gradient(
			90deg,
			var(--text-faint) 0 1px,
			transparent 1px 3px,
			var(--text-faint) 3px 5px,
			transparent 5px 8px,
			var(--text-faint) 8px 9px,
			transparent 9px 12px
		);
		opacity: 0.45;
		margin-bottom: 10px;
	}
	.boot-fine {
		font-size: 7px;
		line-height: 1.6;
		letter-spacing: 0.05em;
		color: var(--text-faint);
	}

	.boot-main {
		padding: 22px 26px 16px;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.boot-heading {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding-bottom: 13px;
		border-bottom: 1px solid var(--line);
	}
	.boot-index {
		font-size: 9px;
		color: var(--text-faint);
		border: 1px solid var(--line);
		padding: 2px 5px;
		margin-top: 2px;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(16px, 1.8vw, 23px);
		font-weight: 600;
		color: var(--phosphor);
		letter-spacing: 0.025em;
		line-height: 1.1;
		text-shadow: 0 0 14px rgba(124, 243, 225, 0.2);
	}
	.boot-heading p {
		margin: 5px 0 0;
		font-size: 8px;
		letter-spacing: 0.1em;
		color: var(--text-faint);
	}
	.boot-lang {
		margin-left: auto;
		display: flex;
		gap: 3px;
		align-items: center;
	}
	.boot-lang button {
		width: 25px;
		height: 25px;
		border: 1px solid var(--line);
		color: var(--text-faint);
		font-size: 8px;
	}
	.boot-lang button:hover {
		color: var(--phosphor);
	}
	.boot-lang button.active {
		color: var(--phosphor);
		border-color: var(--line-strong);
		background: rgba(124, 243, 225, 0.06);
	}
	.boot-close {
		margin-left: 0;
		width: 25px;
		height: 25px;
		border: 1px solid var(--line);
		color: var(--text-faint);
		font-size: 16px;
		line-height: 1;
	}
	.boot-close:hover {
		color: var(--phosphor);
		border-color: var(--phosphor);
	}
	.boot-readout {
		display: grid;
		grid-template-columns: 1fr;
		margin: 14px 0 12px;
		border: 1px solid var(--line-faint);
	}
	.ro-row {
		display: grid;
		grid-template-columns: 150px minmax(0, 1fr);
		padding: 4px 8px;
		border-bottom: 1px solid var(--line-faint);
		font-size: 9px;
		letter-spacing: 0.04em;
	}
	.ro-row:last-child {
		border-bottom: 0;
	}
	.ro-row span {
		color: var(--text-faint);
		font-size: 7px;
		letter-spacing: 0.11em;
	}
	.ro-row b {
		font-weight: 400;
		color: var(--text-dim);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ro-row b.good {
		color: var(--signal-green);
	}
	.ro-row b.bad {
		color: var(--signal-red);
	}
	.boot-copy {
		margin: 0 0 14px;
		font-size: 10px;
		line-height: 1.7;
		color: var(--text-dim);
		max-width: 760px;
	}
	.boot-copy::first-letter {
		color: var(--phosphor);
	}

	.boot-warning {
		border: 1px solid rgba(242, 123, 118, 0.34);
		background: rgba(35, 10, 9, 0.24);
		padding: 11px 12px;
		margin-bottom: 12px;
	}
	.bw-head {
		font-size: 9px;
		letter-spacing: 0.12em;
		color: var(--signal-red);
		margin-bottom: 6px;
	}
	.boot-warning p {
		font-size: 10px;
		line-height: 1.65;
		color: var(--text-dim);
		margin: 0 0 6px;
	}
	.boot-warning ol {
		margin: 4px 0 8px;
		padding-left: 18px;
		font-size: 9px;
		line-height: 1.7;
		color: var(--text-faint);
	}
	.bw-error {
		font-size: 8px;
		line-height: 1.5;
		color: var(--signal-red);
		border-top: 1px solid rgba(242, 123, 118, 0.2);
		padding-top: 6px;
		margin-top: 6px;
		word-break: break-word;
	}
	.bw-actions {
		display: flex;
		gap: 5px;
	}

	.boot-progress {
		border: 1px solid var(--line);
		padding: 12px;
		margin-bottom: 12px;
		background: rgba(2, 9, 7, 0.5);
	}
	.bp-head {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 9px;
		letter-spacing: 0.07em;
		color: var(--phosphor-mid);
		margin-bottom: 6px;
	}
	.bp-meta {
		display: flex;
		justify-content: space-between;
		font-size: 8px;
		color: var(--text-faint);
		margin-top: 5px;
	}
	.bp-note {
		font-size: 8px;
		color: var(--text-faint);
		margin-top: 7px;
	}
	.boot-success,
	.boot-ready-cache,
	.boot-download-note {
		border: 1px solid var(--line);
		padding: 10px 12px;
		margin-bottom: 12px;
		background: rgba(2, 9, 7, 0.5);
	}
	.bs-head {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 9px;
		letter-spacing: 0.12em;
		color: var(--signal-green);
		margin-bottom: 8px;
	}
	.bs-mark {
		font-size: 8px;
	}
	.bs-grid {
		display: grid;
		grid-template-columns: repeat(3, auto minmax(0, 1fr));
		gap: 4px 10px;
		font-size: 8px;
	}
	.bs-grid span,
	.bdn-grid span {
		color: var(--text-faint);
		font-size: 7px;
		letter-spacing: 0.08em;
	}
	.bs-grid b,
	.bdn-grid b {
		color: var(--text-dim);
		font-weight: 400;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.brc-meta {
		display: flex;
		gap: 14px;
		font-size: 8px;
		color: var(--text-faint);
	}
	.bdn-head {
		font-size: 9px;
		letter-spacing: 0.11em;
		color: var(--phosphor-mid);
		margin-bottom: 8px;
	}
	.bdn-grid {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 3px 10px;
		font-size: 8px;
	}
	.boot-download-note p {
		margin: 8px 0 0;
		font-size: 8px;
		line-height: 1.6;
		color: var(--text-faint);
	}
	.boot-actions {
		margin-top: auto;
		display: flex;
		align-items: center;
		gap: 6px;
		padding-top: 8px;
	}
	.boot-primary {
		min-height: 36px;
		padding: 6px 18px;
		font-family: var(--font-display);
		font-size: 9px;
	}
	.btn.ghost {
		min-height: 36px;
		border-color: var(--line);
		color: var(--text-faint);
	}
	.boot-mini-note {
		font-size: 8px;
		color: var(--text-faint);
	}
	.boot-foot {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		border-top: 1px solid var(--line-faint);
		margin-top: 12px;
		padding-top: 6px;
		font-size: 7px;
		letter-spacing: 0.05em;
		color: var(--text-faint);
	}

	@media (max-width: 820px) {
		.boot-grid {
			grid-template-columns: 1fr;
			min-height: 0;
		}
		.boot-brand {
			display: none;
		}
		.boot-main {
			padding: 16px;
		}
		.boot-readout {
			display: none;
		}
		.boot-tape .tape-mid {
			display: none;
		}
		.bs-grid {
			grid-template-columns: auto minmax(0, 1fr);
		}
	}
</style>
