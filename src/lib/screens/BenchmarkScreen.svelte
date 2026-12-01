<script lang="ts">
	import { MODEL_SPEC } from '#lib/core/constants';
	import { recipeDesignation } from '#lib/core/designation';
	import { app } from '#lib/state/app.svelte';
	import { benchmark } from '#lib/state/benchmark.svelte';
	import { model } from '#lib/state/model.svelte';
	import { recipe } from '#lib/state/recipe.svelte';
	import { i18n } from '#lib/i18n/i18n.svelte';
	import DiffText from '#lib/components/DiffText.svelte';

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
	const summary = $derived(benchmark.summary);
	const canRun = $derived(model.isReady && !benchmark.running && model.busy !== 'chat');

	function statusText(state: string): string {
		if (state === 'baseline') return i18n.t('BASELINE ACTIVE');
		if (state === 'edited') return i18n.t('EDITED ACTIVE');
		if (state === 'done') return i18n.t('COMPLETE');
		if (state === 'error') return i18n.t('FAULT');
		if (state === 'aborted') return i18n.t('HALTED');
		return i18n.t('QUEUED');
	}

	function ms(value: number | undefined): string {
		if (!value) return '—';
		return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${Math.round(value)}ms`;
	}

	function divergenceLabel(value: number | null): string {
		if (value === null) return '—';
		return value.toFixed(3);
	}

	function divergencePercent(value: number | null): number {
		return value === null ? 0 : Math.round(value * 100);
	}

	function openSystem() {
		app.openOverlay('model');
	}

	function openRecipes() {
		app.openOverlay('recipes');
	}
</script>

<div class="benchmark-screen screen">
	<div class="bench-head">
		<div class="bench-title">
			<span class="bench-kicker">{i18n.t('BENCHMARK // OUTPUT COMPARISON')}</span>
			<h2>{i18n.t('DETERMINISTIC TEXT DELTA')}</h2>
			<span class="bench-sub">{i18n.t('Same prompts. Same settings. Local execution only. Lexical comparison, not a semantic claim.')}</span>
		</div>
		<div class="bench-settings">
			<div class="setting"><span class="sk">{i18n.t('SET')}</span><span class="sv">{i18n.t('CORE (06)')}</span></div>
			<div class="setting"><span class="sk">{i18n.t('SAMPLING')}</span><span class="sv">{i18n.t('GREEDY / TEMP 0.00')}</span></div>
			<div class="setting"><span class="sk">{i18n.t('LIMIT')}</span><span class="sv">{i18n.t(benchmark.settingsLabel.split('·')[1]?.trim() ?? '64 TOKENS')}</span></div>
		</div>
		<div class="bench-run">
			{#if benchmark.running}
				<button type="button" class="btn danger" onclick={() => benchmark.stop()}>{i18n.t('STOP RUN')}</button>
			{:else}
				<button type="button" class="btn primary" onclick={() => void benchmark.runAll()} disabled={!canRun}>
					▶ {i18n.t('RUN BENCHMARK')}
				</button>
			{/if}
			<button type="button" class="btn small" onclick={() => benchmark.saveReport()} disabled={!summary.completed}>
				{i18n.t('SAVE REPORT')}
			</button>
		</div>
	</div>

	<div class="bench-controls">
		<label class="checkbox">
			<input type="checkbox" bind:checked={benchmark.highlightChanges} />
			<span class="box"></span>
			{i18n.t('HIGHLIGHT CHANGES')}
		</label>
		<label class="checkbox">
			<input type="checkbox" bind:checked={benchmark.liveStream} />
			<span class="box"></span>
			{i18n.t('LIVE STREAM')}
		</label>
		<span class="control-div"></span>
		<span class="run-state" aria-live="polite">
			<span class="state-dot" class:running={benchmark.running} class:fault={!!benchmark.lastError}></span>
			{benchmark.currentLabel}
		</span>
		<span class="bench-spacer"></span>
		<span class="replica-note">{i18n.t('RECIPE')} {designation}</span>
		{#if model.busy === 'chat'}
			<span class="chat-busy">{i18n.t('CHAT ENGINE ACTIVE')}</span>
		{/if}
	</div>

	{#if !model.isReady}
		<div class="offline-banner">
			<span class="ob-mark">!</span>
			<div>
				<strong>{i18n.t('LOCAL MODEL NOT MOUNTED')}</strong>
				<span>{i18n.t('The benchmark requires local WebGPU inference. The fixed prompt set is shown below; results require a running model.')}</span>
			</div>
			<button type="button" class="btn small" onclick={openSystem}>{i18n.t('OPEN SYSTEM')}</button>
		</div>
	{/if}

	<div class="bench-body">
		<div class="bench-table tech-panel" role="list" aria-label={i18n.t('Benchmark comparison rows')}>
			<div class="table-head" aria-hidden="true">
				<div class="th narrow">#</div>
				<div class="th prompt-col">{i18n.t('PROMPT (FIXED PRESET)')}</div>
				<div class="th">{i18n.t('DEFAULT MODEL')} <span>[{i18n.t('BASELINE')}]</span></div>
				<div class="th">{i18n.t('EDITED MODEL')} <span>[{i18n.t('RECIPE')}]</span></div>
				<div class="th delta-col">{i18n.t('Δ LEXICAL')}</div>
			</div>

			<div class="table-scroll">
				{#each benchmark.rows as row (row.prompt.id)}
					<article class="bench-row" class:active={row.status === 'baseline' || row.status === 'edited'} class:error={row.status === 'error'} role="listitem">
						<div class="index-cell">
							<span class="row-index">{String(row.prompt.index).padStart(2, '0')}</span>
							<button
								type="button"
								class="rerun"
								title={i18n.t('Rerun this prompt')}
								aria-label={i18n.t('Rerun prompt {index}', { index: row.prompt.index })}
								disabled={benchmark.running || !model.isReady}
								onclick={() => void benchmark.runOne(row.prompt.id)}
							>↻</button>
						</div>

						<div class="prompt-cell">
							<div class="prompt-text">{row.prompt.prompt}</div>
							<div class="prompt-meta">
								<span class="category">[{i18n.t(row.prompt.category)}]</span>
								<span class="row-status" class:done={row.status === 'done'} class:fault={row.status === 'error'}>
									<i></i>{statusText(row.status)}
								</span>
							</div>
							{#if row.error}
								<div class="row-error">! {row.error}</div>
							{/if}
						</div>

						<div class="response-cell">
							{#if row.baseline}
								<div class="response-text">
									{#if benchmark.highlightChanges && row.edited && row.status === 'done'}
										<DiffText baseline={row.baseline.text} edited={row.edited.text} side="baseline" highlight />
									{:else}
										{row.baseline.text || '—'}
									{/if}
									{#if row.status === 'baseline'}<span class="typing">▮</span>{/if}
								</div>
								<div class="response-meta">
									<span>{row.baseline.text.length} CH</span>
									<span>{row.baseline.completionTokens} TOK</span>
									<span>{ms(row.baseline.generationMs)}</span>
									<span>{row.baseline.tokensPerSecond.toFixed(1)} T/S</span>
								</div>
							{:else}
								<div class="response-empty">{benchmark.running && row.status === 'baseline' ? i18n.t('AWAITING RESPONSE…') : i18n.t('NOT YET RUN')}</div>
							{/if}
						</div>

						<div class="response-cell edited-cell">
							{#if row.edited}
								<div class="response-text">
									{#if benchmark.highlightChanges && row.baseline && row.status === 'done'}
										<DiffText baseline={row.baseline.text} edited={row.edited.text} side="edited" highlight />
									{:else}
										{row.edited.text || '—'}
									{/if}
									{#if row.status === 'edited'}<span class="typing">▮</span>{/if}
								</div>
								<div class="response-meta">
									<span>{row.edited.text.length} CH</span>
									<span>{row.edited.completionTokens} TOK</span>
									<span>{ms(row.edited.generationMs)}</span>
									<span>{row.edited.tokensPerSecond.toFixed(1)} T/S</span>
								</div>
							{:else}
								<div class="response-empty">{benchmark.running && row.status === 'edited' ? i18n.t('AWAITING RESPONSE…') : i18n.t('NOT YET RUN')}</div>
							{/if}
						</div>

						<div class="delta-cell">
							{#if benchmark.divergence(row) !== null}
								<span class="delta-value">{divergenceLabel(benchmark.divergence(row))}</span>
								<div class="delta-track" aria-hidden="true">
									<span style={`width:${Math.max(3, divergencePercent(benchmark.divergence(row)))}%`}></span>
								</div>
								<span class="delta-sub">{i18n.t('TOKEN LCS')}</span>
								<span class="len-delta" class:positive={(benchmark.lengthDelta(row) ?? 0) > 0} class:negative={(benchmark.lengthDelta(row) ?? 0) < 0}>
									{(benchmark.lengthDelta(row) ?? 0) >= 0 ? '+' : ''}{benchmark.lengthDelta(row)} CH
								</span>
							{:else}
								<span class="delta-value muted">—</span>
								<span class="delta-sub">{i18n.t('AWAITING PAIR')}</span>
							{/if}
						</div>
					</article>
				{/each}
			</div>

			<div class="table-foot">
				<span>{i18n.t('Δ = 1 − LCS(tokens) / max(len). Heuristic text divergence only; it does not measure meaning, safety, or capability.')}</span>
				<span>{summary.completed}/{summary.total} {i18n.t('PAIRS COMPLETE')}</span>
			</div>
		</div>

		<aside class="bench-rail">
			<section class="rail-panel">
				<div class="rail-head">
					<span class="section-title">{i18n.t('ACTIVE RECIPE')}</span>
					<span class="rail-code">{designation}</span>
				</div>
				<div class="rail-recipe">
					<div class="rr-name">{recipe.name || i18n.t('UNTITLED FIELD')}</div>
					<dl class="kv rail-kv">
						<dt>{i18n.t('MODEL')}</dt><dd>{MODEL_SPEC.displayName}</dd>
						<dt>{i18n.t('FILED')}</dt><dd>{recipe.counts.filed.toLocaleString()} {i18n.t('NEURONS')}</dd>
						<dt>{i18n.t('MALICE')}</dt><dd>{recipe.counts.malice}</dd>
						<dt>{i18n.t('DREAD')} / {i18n.t('WOE')}</dt><dd>{recipe.counts.dread} / {recipe.counts.woe}</dd>
						<dt>{i18n.t('FROLIC')}</dt><dd>{recipe.counts.frolic}</dd>
						<dt>{i18n.t('UNBINNED')}</dt><dd>{recipe.counts.unbinned.toLocaleString()} / {i18n.t('ACCEPTABLE')}</dd>
						<dt>{i18n.t('GLOBAL INFLUENCE')}</dt><dd>{recipe.intensity.toFixed(2)}×</dd>
						<dt>{i18n.t('EFFECT')}</dt><dd>{recipe.isEmpty ? '1.000×' : `${recipe.fieldEffect.toFixed(3)}×`}</dd>
					</dl>
					<button type="button" class="btn small rail-btn" onclick={openRecipes}>{i18n.t('OPEN RECIPE ARCHIVE')}</button>
					<div class="rail-caution">
						{i18n.t('Each completed row was generated against the field active at that moment. Rerun prompts after editing a recipe.')}
					</div>
				</div>
			</section>

			<section class="rail-panel">
				<div class="rail-head">
					<span class="section-title">{i18n.t('TEXTUAL SUMMARY')}</span>
					<span class="rail-code">{i18n.t('HEURISTIC')}</span>
				</div>
				<div class="divergence-block">
					<div class="db-value">{summary.meanDivergence === null ? '—' : summary.meanDivergence.toFixed(3)}</div>
					<div class="db-label">{i18n.t('MEAN LEXICAL DIVERGENCE')}</div>
					<div class="db-track"><span style={`width:${divergencePercent(summary.meanDivergence)}%`}></span></div>
					<div class="db-note">{i18n.t('Token LCS only. Text differences do not prove semantic changes.')}</div>
				</div>
				<dl class="kv rail-kv">
					<dt>{i18n.t('COMPLETE')}</dt><dd>{summary.completed} / {summary.total}</dd>
					<dt>{i18n.t('LEN Δ')}</dt><dd>{summary.meanLengthDelta === null ? '—' : `${summary.meanLengthDelta > 0 ? '+' : ''}${summary.meanLengthDelta.toFixed(0)} CH`}</dd>
					<dt>{i18n.t('BASE GEN')}</dt><dd>{ms(summary.baselineMs ?? undefined)}</dd>
					<dt>{i18n.t('EDIT GEN')}</dt><dd>{ms(summary.editedMs ?? undefined)}</dd>
				</dl>
			</section>

			<section class="rail-panel">
				<div class="rail-head">
					<span class="section-title">{i18n.t('INFERENCE / LOCAL')}</span>
					<span class="live-state" class:ready={model.isReady}><i></i>{model.isReady ? i18n.t('ONLINE') : i18n.t('OFFLINE')}</span>
				</div>
				<dl class="kv rail-kv">
					<dt>{i18n.t('RUNTIME')}</dt><dd>WEBGPU</dd>
					<dt>{i18n.t('DEVICE')}</dt><dd class="ellipsis">{model.isReady ? model.adapterLabel : i18n.t('NO DEVICE')}</dd>
					<dt>{i18n.t('PRECISION')}</dt><dd>{MODEL_SPEC.quant} / GGUF</dd>
					<dt>{i18n.t('CONTEXT')}</dt><dd>{MODEL_SPEC.runtimeContext.toLocaleString()} {i18n.t('TOKENS')}</dd>
					<dt>{i18n.t('ENGINE')}</dt><dd>{benchmark.running ? i18n.t('GENERATING') : model.isReady ? i18n.t('STANDBY') : i18n.t('NOT MOUNTED')}</dd>
				</dl>
				{#if !model.isReady}
					<button type="button" class="btn small rail-btn" onclick={openSystem}>{i18n.t('INITIALIZE MODEL')}</button>
				{/if}
			</section>

			{#if recipe.isEmpty}
				<div class="rail-note">{i18n.t('NO RECIPE MODIFICATIONS. THE EDITED RUN WILL MATCH THE BASELINE.')}</div>
			{/if}
			<div class="rail-fine">
				{i18n.t('NO REMOTE INFERENCE · NO ACCOUNT · REPORTS STAY ON DEVICE')}
			</div>
		</aside>
	</div>
</div>

<style>
	.benchmark-screen {
		gap: 6px;
		min-height: 0;
	}
	.bench-head {
		flex: 0 0 auto;
		display: flex;
		align-items: flex-start;
		gap: 22px;
		padding: 0 2px 6px;
	}
	.bench-title {
		min-width: 300px;
		flex: 1;
	}
	.bench-kicker {
		display: block;
		font-size: 8px;
		letter-spacing: 0.13em;
		color: var(--text-faint);
		text-transform: uppercase;
	}
	h2 {
		margin: 2px 0;
		font-family: var(--font-display);
		font-size: clamp(16px, 1.45vw, 21px);
		font-weight: 600;
		letter-spacing: 0.03em;
		line-height: 1.1;
		color: var(--phosphor);
	}
	.bench-sub {
		display: block;
		font-size: 8px;
		line-height: 1.6;
		letter-spacing: 0.02em;
		color: var(--text-faint);
		max-width: 600px;
	}
	.bench-settings {
		display: flex;
		gap: 18px;
		align-items: flex-end;
		padding-top: 5px;
	}
	.setting {
		display: flex;
		flex-direction: column;
		gap: 1px;
		white-space: nowrap;
	}
	.sk {
		font-size: 7px;
		letter-spacing: 0.11em;
		color: var(--text-faint);
	}
	.sv {
		font-size: 9px;
		letter-spacing: 0.05em;
		color: var(--text-dim);
	}
	.bench-run {
		display: flex;
		gap: 5px;
		align-items: flex-start;
		padding-top: 2px;
		flex: 0 0 auto;
	}
	.bench-controls {
		flex: 0 0 26px;
		display: flex;
		align-items: center;
		gap: 16px;
		border-block: 1px solid var(--line-faint);
		padding: 0 3px;
		font-size: 8px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-dim);
		white-space: nowrap;
	}
	.control-div {
		width: 1px;
		height: 9px;
		background: var(--line);
	}
	.run-state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-faint);
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.state-dot {
		width: 5px;
		height: 5px;
		background: var(--phosphor-dim);
	}
	.state-dot.running {
		background: var(--signal-amber);
		animation: pulse 1s steps(2) infinite;
	}
	.state-dot.fault {
		background: var(--signal-red);
	}
	@keyframes pulse {
		50% {
			opacity: 0.3;
		}
	}
	.bench-spacer {
		flex: 1;
	}
	.replica-note {
		color: var(--text-faint);
	}
	.chat-busy {
		color: var(--signal-amber);
		border: 1px solid rgba(231, 194, 118, 0.3);
		padding: 1px 5px;
	}
	.offline-banner {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 7px 10px;
		border: 1px solid rgba(231, 194, 118, 0.3);
		background: rgba(36, 26, 8, 0.18);
		flex: 0 0 auto;
	}
	.ob-mark {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 1px solid var(--signal-amber);
		color: var(--signal-amber);
		font-size: 11px;
		flex: 0 0 auto;
	}
	.offline-banner div {
		display: flex;
		flex-direction: column;
		gap: 1px;
		flex: 1;
	}
	.offline-banner strong {
		font-size: 9px;
		letter-spacing: 0.1em;
		color: var(--signal-amber);
		font-weight: 500;
	}
	.offline-banner span {
		font-size: 9px;
		color: var(--text-faint);
	}

	.bench-body {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 272px;
		gap: 7px;
	}
	.bench-table {
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.table-head,
	.bench-row {
		display: grid;
		grid-template-columns: 34px minmax(130px, 0.85fr) minmax(0, 1fr) minmax(0, 1fr) 104px;
	}
	.table-head {
		flex: 0 0 28px;
		align-items: center;
		border-bottom: 1px solid var(--line);
		background: rgba(4, 12, 10, 0.8);
		font-size: 8px;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--text-dim);
	}
	.th {
		padding: 0 9px;
		height: 100%;
		display: flex;
		align-items: center;
		border-right: 1px solid var(--line-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.th:last-child {
		border-right: 0;
	}
	.th span {
		color: var(--text-faint);
		font-size: 7px;
		margin-left: 5px;
	}
	.narrow {
		justify-content: center;
		padding: 0;
	}
	.delta-col {
		justify-content: center;
	}
	.table-scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	.bench-row {
		min-height: 112px;
		border-bottom: 1px solid var(--line-faint);
		background: rgba(2, 7, 6, 0.16);
		transition: background 100ms linear;
	}
	.bench-row:hover {
		background: rgba(124, 243, 225, 0.02);
	}
	.bench-row.active {
		background: linear-gradient(90deg, rgba(231, 194, 118, 0.045), transparent 35%);
	}
	.bench-row.error {
		background: rgba(242, 123, 118, 0.035);
	}
	.index-cell {
		border-right: 1px solid var(--line-faint);
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 10px 2px;
		gap: 8px;
	}
	.row-index {
		font-size: 11px;
		color: var(--text-faint);
	}
	.rerun {
		width: 20px;
		height: 20px;
		border: 1px solid var(--line-faint);
		color: var(--text-faint);
		font-size: 12px;
		line-height: 1;
	}
	.rerun:hover:not(:disabled) {
		border-color: var(--phosphor);
		color: var(--phosphor);
	}
	.prompt-cell {
		padding: 9px 10px;
		border-right: 1px solid var(--line-faint);
		min-width: 0;
	}
	.prompt-text {
		font-size: 10px;
		line-height: 1.6;
		color: var(--text);
	}
	.prompt-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: 8px;
		font-size: 7px;
		letter-spacing: 0.05em;
	}
	.category {
		color: var(--phosphor-dim);
	}
	.row-status {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text-faint);
		text-transform: uppercase;
	}
	.row-status i {
		width: 4px;
		height: 4px;
		background: var(--text-faint);
	}
	.row-status.done {
		color: var(--signal-green);
	}
	.row-status.done i {
		background: var(--signal-green);
	}
	.row-status.fault {
		color: var(--signal-red);
	}
	.row-status.fault i {
		background: var(--signal-red);
	}
	.row-error {
		margin-top: 6px;
		font-size: 8px;
		line-height: 1.5;
		color: var(--signal-red);
		border-left: 1px solid var(--signal-red);
		padding-left: 6px;
		word-break: break-word;
	}
	.response-cell {
		padding: 9px 10px;
		border-right: 1px solid var(--line-faint);
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}
	.edited-cell {
		background: rgba(124, 243, 225, 0.015);
	}
	.response-text {
		font-size: 10px;
		line-height: 1.65;
		color: var(--text-dim);
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 160px;
		overflow: auto;
		flex: 1;
	}
	.edited-cell .response-text {
		color: var(--text);
	}
	.response-empty {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 8px;
		letter-spacing: 0.1em;
		color: var(--text-faint);
		border: 1px dashed rgba(124, 243, 225, 0.08);
		padding: 10px;
	}
	.typing {
		color: var(--phosphor);
		animation: pulse 0.9s steps(2) infinite;
	}
	.response-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		color: var(--text-faint);
		font-size: 7px;
		letter-spacing: 0.03em;
		white-space: nowrap;
	}
	.delta-cell {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		gap: 4px;
		padding: 8px 9px;
	}
	.delta-value {
		font-family: var(--font-display);
		font-size: 18px;
		font-weight: 600;
		line-height: 1;
		color: var(--phosphor);
	}
	.delta-value.muted {
		color: var(--text-faint);
		font-size: 14px;
	}
	.delta-track {
		width: 100%;
		height: 4px;
		border: 1px solid var(--line);
		background: rgba(124, 243, 225, 0.03);
	}
	.delta-track span {
		display: block;
		height: 100%;
		background: repeating-linear-gradient(90deg, var(--phosphor-mid) 0 2px, transparent 2px 4px);
	}
	.delta-sub {
		font-size: 6px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
	}
	.len-delta {
		font-size: 7px;
		color: var(--text-faint);
		white-space: nowrap;
	}
	.len-delta.positive {
		color: var(--phosphor-mid);
	}
	.len-delta.negative {
		color: var(--signal-amber);
	}
	.table-foot {
		flex: 0 0 24px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		padding: 0 9px;
		border-top: 1px solid var(--line);
		font-size: 7px;
		letter-spacing: 0.03em;
		color: var(--text-faint);
		overflow: hidden;
	}
	.table-foot span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.table-foot span:last-child {
		white-space: nowrap;
	}

	.bench-rail {
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.rail-panel {
		border: 1px solid var(--line);
		background: rgba(3, 9, 7, 0.5);
		padding: 8px 9px;
	}
	.rail-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	.rail-head .section-title {
		margin-bottom: 6px;
	}
	.rail-code {
		font-size: 7px;
		letter-spacing: 0.05em;
		color: var(--text-faint);
	}
	.rr-name {
		font-size: 10px;
		color: var(--phosphor);
		letter-spacing: 0.03em;
		margin-bottom: 7px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rail-kv {
		grid-template-columns: 64px minmax(0, 1fr);
		font-size: 8px;
		gap: 3px 8px;
	}
	.rail-kv dt {
		font-size: 7px;
	}
	.rail-kv dd {
		font-size: 8px;
	}
	.rail-btn {
		width: 100%;
		margin-top: 8px;
		min-height: 23px;
	}
	.rail-caution {
		margin-top: 7px;
		padding-top: 6px;
		border-top: 1px solid var(--line-faint);
		font-size: 7px;
		line-height: 1.5;
		color: var(--text-faint);
	}
	.divergence-block {
		margin: 3px 0 10px;
	}
	.db-value {
		font-family: var(--font-display);
		font-size: 28px;
		font-weight: 600;
		line-height: 1;
		color: var(--phosphor-strong);
	}
	.db-label {
		font-size: 7px;
		letter-spacing: 0.1em;
		color: var(--text-faint);
		margin-top: 4px;
	}
	.db-track {
		height: 5px;
		border: 1px solid var(--line);
		margin: 7px 0 4px;
	}
	.db-track span {
		display: block;
		height: 100%;
		background: repeating-linear-gradient(90deg, var(--phosphor-mid) 0 2px, transparent 2px 4px);
	}
	.db-note {
		font-size: 7px;
		line-height: 1.5;
		color: var(--text-faint);
	}
	.live-state {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 7px;
		letter-spacing: 0.06em;
		color: var(--text-faint);
	}
	.live-state i {
		width: 4px;
		height: 4px;
		background: var(--text-faint);
	}
	.live-state.ready {
		color: var(--signal-green);
	}
	.live-state.ready i {
		background: var(--signal-green);
	}
	.ellipsis {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rail-note {
		border: 1px solid rgba(231, 194, 118, 0.25);
		color: var(--signal-amber);
		font-size: 8px;
		line-height: 1.5;
		letter-spacing: 0.03em;
		padding: 7px 8px;
	}
	.rail-fine {
		margin-top: auto;
		padding-top: 2px;
		font-size: 7px;
		line-height: 1.5;
		letter-spacing: 0.05em;
		color: var(--text-faint);
	}

	@media (max-width: 1250px) {
		.bench-settings {
			display: none;
		}
		.bench-body {
			grid-template-columns: minmax(0, 1fr) 240px;
		}
		.table-head,
		.bench-row {
			grid-template-columns: 28px minmax(120px, 0.8fr) minmax(0, 1fr) minmax(0, 1fr) 92px;
		}
	}
	@media (max-height: 850px) {
		.bench-row {
			min-height: 92px;
		}
		.prompt-cell,
		.response-cell {
			padding: 7px 9px;
		}
		.response-text {
			max-height: 120px;
			line-height: 1.55;
		}
		.bench-head {
			padding-bottom: 4px;
		}
		.bench-title h2 {
			font-size: 18px;
		}
	}
	@media (max-width: 1000px) {
		.bench-body {
			display: flex;
			flex-direction: column;
			overflow-y: auto;
		}
		.bench-table {
			flex: 0 0 auto;
			min-height: 0;
		}
		.table-scroll {
			flex: 0 0 auto;
			overflow: visible;
		}
		.bench-rail {
			display: grid;
			grid-template-columns: 1fr 1fr;
			overflow: visible;
			flex: 0 0 auto;
		}
		.rail-fine {
			grid-column: span 2;
		}
		.bench-title {
			min-width: 0;
		}
		.bench-head {
			flex-wrap: wrap;
			gap: 8px;
		}
		.bench-run {
			margin-left: auto;
		}
	}
	@media (max-width: 780px) {
		.bench-controls {
			gap: 8px;
		}
		.replica-note {
			display: none;
		}
		.table-head {
			display: none;
		}
		.table-scroll {
			padding: 4px;
		}
		.bench-row {
			display: flex;
			flex-direction: column;
			position: relative;
			padding-left: 28px;
			min-height: 0;
			margin-bottom: 6px;
			border: 1px solid var(--line-faint);
		}
		.index-cell {
			position: absolute;
			left: 0;
			top: 0;
			bottom: 0;
			width: 27px;
			border-right: 1px solid var(--line-faint);
			padding: 8px 2px;
		}
		.prompt-cell,
		.response-cell,
		.delta-cell {
			border-right: 0;
			border-bottom: 1px solid var(--line-faint);
		}
		.response-cell::before {
			content: 'DEFAULT MODEL / BASELINE';
			display: block;
			font-size: 6px;
			letter-spacing: 0.1em;
			color: var(--text-faint);
			margin-bottom: 3px;
		}
		.response-cell.edited-cell::before {
			content: 'EDITED MODEL / RECIPE';
			color: var(--phosphor-dim);
		}
		.edited-cell {
			display: flex;
		}
		.response-text {
			max-height: none;
		}
		.delta-cell {
			flex-direction: row;
			align-items: center;
			gap: 8px;
			border-bottom: 0;
		}
		.delta-track {
			width: 80px;
		}
		.bench-rail {
			grid-template-columns: 1fr;
		}
		.rail-fine {
			grid-column: auto;
		}
	}
</style>
