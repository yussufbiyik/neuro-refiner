<script lang="ts">
	import { onMount } from 'svelte';
	import { MODEL_KEY, MODEL_SPEC, TOTAL_NEURONS } from '#lib/core/constants';
	import { recipeDesignation } from '#lib/core/designation';
	import {
		codeLengthLabel,
		decodeRecipe,
		encodeRecipe,
		parseRecipeFile,
		recipeFile,
		recipeShareUrl,
		type DecodedRecipe
	} from '#lib/recipes/codec';
	import {
		normalizeRecipe,
		recipeMatchesModel,
		type Recipe,
		type RecipeSummary
	} from '#lib/recipes/schema';
	import { recipe } from '#lib/state/recipe.svelte';
	import { app } from '#lib/state/app.svelte';
	import { model } from '#lib/state/model.svelte';
	import { closeOnBackdrop } from '#lib/utils/backdrop';
	import { i18n } from '#lib/i18n/i18n.svelte';

	let shareBusy = $state(false);
	let shareCode = $state('');
	let shareHash = $state('');
	let shareBytes = $state(0);
	let shareError = $state<string | null>(null);
	let copied = $state<'code' | 'url' | null>(null);

	let importText = $state('');
	let importBusy = $state(false);
	let importError = $state<string | null>(null);
	let importPreview = $state<Recipe | null>(null);
	let importHash = $state('');
	let importMismatch = $state(false);
	let importSource = $state('CODE');

	let newConfirm = $state(false);
	let deleteConfirm = $state<string | null>(null);
	let loadConfirm = $state<string | null>(null);
	let fileInput: HTMLInputElement;
	let panelEl = $state<HTMLDivElement>();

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

	onMount(() => {
		void recipe.refreshSaved();
		panelEl?.focus();
		if (app.sharedRecipeCode) {
			importText = app.sharedRecipeCode;
			importSource = 'SHARED LINK';
			void decodeImport();
		}
	});

	function summaryDesignation(summary: RecipeSummary): string {
		return recipeDesignation({
			name: summary.name,
			filed: summary.classified,
			dread: summary.binCounts.dread,
			woe: summary.binCounts.woe,
			malice: summary.binCounts.malice,
			frolic: summary.binCounts.frolic,
			bins: summary.bins,
			intensity: summary.intensity
		});
	}

	function updatedLabel(summary: RecipeSummary): string {
		try {
			return new Date(summary.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
		} catch {
			return '—';
		}
	}

	async function copyText(value: string, kind: 'code' | 'url') {
		try {
			await navigator.clipboard.writeText(value);
			copied = kind;
			setTimeout(() => (copied = null), 1600);
			app.notify(i18n.t(kind === 'url' ? 'SHARE URL COPIED' : 'RECIPE CODE COPIED'), 'ok');
		} catch {
			app.notify(i18n.t('CLIPBOARD ACCESS DENIED — SELECT THE CODE MANUALLY'), 'warn');
		}
	}

	async function generateShare() {
		shareBusy = true;
		shareError = null;
		try {
			const encoded = await encodeRecipe(recipe.toRecipe());
			shareCode = encoded.code;
			shareHash = encoded.hash;
			shareBytes = encoded.byteSize;
			app.notify(i18n.t('RECIPE CODE GENERATED — WEIGHTS NOT INCLUDED'), 'ok');
		} catch (error) {
			shareError = error instanceof Error ? error.message : String(error);
		} finally {
			shareBusy = false;
		}
	}

	function downloadShareFile() {
		if (!shareCode) return;
		const file = recipeFile(recipe.toRecipe(), shareHash);
		const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `neuro-refiner-${designation.replace(/^R-/, '').replace(/-/g, '').toLowerCase()}-${shareHash.slice(0, 6)}.nrf`;
		document.body.appendChild(anchor);
		anchor.click();
		anchor.remove();
		URL.revokeObjectURL(url);
		app.notify(i18n.t('RECIPE FILE EXPORTED'), 'ok');
	}

	function copyShareUrl() {
		if (!shareCode) return;
		const url = recipeShareUrl(location.origin, location.pathname, shareCode);
		void copyText(url, 'url');
	}

	async function decodeImport() {
		const value = importText.trim();
		if (!value) {
			importError = 'PASTE A RECIPE CODE, URL, OR FILE CONTENTS FIRST.';
			return;
		}
		importBusy = true;
		importError = null;
		importPreview = null;
		try {
			let decoded: DecodedRecipe;
			if (value.startsWith('{')) {
				const parsed = parseRecipeFile(value);
				const normalized = normalizeRecipe(parsed.recipe);
				importPreview = normalized;
				importHash = parsed.hash ?? '';
				importMismatch = !recipeMatchesModel(normalized.model);
				importSource = 'FILE / JSON';
			} else {
				decoded = await decodeRecipe(value, MODEL_KEY);
				importPreview = decoded.recipe;
				importHash = decoded.hash;
				importMismatch = decoded.modelMismatch;
				importSource = value.includes('http') ? 'SHARED URL' : 'CODE';
			}
		} catch (error) {
			importError = error instanceof Error ? error.message.toUpperCase() : String(error).toUpperCase();
		} finally {
			importBusy = false;
		}
	}

	function loadPreview() {
		if (!importPreview || importMismatch) return;
		recipe.importRecipe(importPreview);
		app.sharedRecipeCode = null;
		app.notify(i18n.t('RECIPE LOADED INTO WORKING FIELD'), 'ok');
		importPreview = null;
		importText = '';
		void recipe.refreshSaved();
	}

	async function handleFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		if (file.size > 16 * 1024 * 1024) {
			importError = 'RECIPE FILE IS TOO LARGE.';
			return;
		}
		importBusy = true;
		importError = null;
		try {
			const text = await file.text();
			importText = text;
			importSource = 'FILE / JSON';
			await decodeImport();
		} catch (error) {
			importError = error instanceof Error ? error.message.toUpperCase() : String(error);
		} finally {
			importBusy = false;
			input.value = '';
		}
	}

	async function saveCurrent() {
		if (!recipe.name.trim()) {
			recipe.name = i18n.t('UNTITLED REFINEMENT');
		}
		const ok = await recipe.saveNamed();
		app.notify(i18n.t(ok ? 'WORKING FIELD SAVED TO LOCAL ARCHIVE' : 'ARCHIVE WRITE FAILED'), ok ? 'ok' : 'error');
	}

	async function loadSaved(id: string) {
		const loaded = await recipe.loadSaved(id);
		if (loaded) {
			app.notify(i18n.t('ARCHIVED FIELD LOADED'), 'ok');
			shareCode = '';
			shareHash = '';
			importPreview = null;
		}
	}

	async function deleteSaved(id: string) {
		const ok = await recipe.deleteSaved(id);
		deleteConfirm = null;
		app.notify(i18n.t(ok ? 'ARCHIVED FIELD DELETED' : 'ARCHIVE DELETE FAILED'), ok ? 'info' : 'error');
	}

	function newField() {
		recipe.resetToEmpty('');
		newConfirm = false;
		shareCode = '';
		shareHash = '';
		app.notify(i18n.t('NEW WORKING FIELD CREATED'), 'info');
	}

	function close() {
		app.closeOverlay();
	}
</script>

<div class="overlay-backdrop" use:closeOnBackdrop={close}>
	<div class="overlay wide recipe-panel" bind:this={panelEl} tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="archive-title">
		<div class="overlay-head">
			<div>
				<div class="overlay-sub">{i18n.t('LOCAL ARCHIVE // RECIPE REGISTRY')}</div>
				<div class="overlay-title" id="archive-title">{i18n.t('RECIPE ARCHIVE & TRANSFER')}</div>
			</div>
			<span class="archive-model">{i18n.t('PINNED TO')} {MODEL_SPEC.displayName} · {MODEL_SPEC.quant}</span>
			<button type="button" class="overlay-close" aria-label={i18n.t('Close recipe archive')} onclick={close}>×</button>
		</div>

		<div class="archive-grid">
			<aside class="archive-list">
				<div class="working-card tech-panel">
					<div class="wc-head">
						<span class="label">{i18n.t('WORKING FIELD')}</span>
						<span class="wc-code">{designation}</span>
					</div>
					<div class="wc-name">{recipe.name || i18n.t('UNTITLED REFINEMENT')}</div>
					<div class="wc-stats">
						<span><b>{recipe.counts.filed.toLocaleString()}</b> {i18n.t('FILED')}</span>
						<span><b>{recipe.counts.malice}</b> {i18n.t('MALICE')}</span>
						<span><b>{recipe.isEmpty ? '1.000×' : `${recipe.fieldEffect.toFixed(3)}×`}</b> {i18n.t('EFFECT')}</span>
					</div>
					<div class="wc-actions">
						<button type="button" class="btn small primary" onclick={() => void saveCurrent()} disabled={!recipe.hydrated}>
							{i18n.t('SAVE TO ARCHIVE')}
						</button>
						<button type="button" class="btn small quiet" onclick={() => (newConfirm = true)}>{i18n.t('NEW FIELD')}</button>
					</div>
					{#if newConfirm}
						<div class="inline-confirm">
							<span>{i18n.t('REPLACE THE WORKING FIELD WITH A BLANK RECIPE?')}</span>
							<div>
								<button type="button" class="btn small danger" onclick={newField}>{i18n.t('CONFIRM')}</button>
								<button type="button" class="btn small quiet" onclick={() => (newConfirm = false)}>{i18n.t('CANCEL')}</button>
							</div>
						</div>
					{/if}
					<div class="autosave">
						{i18n.t('AUTOSAVE')} {recipe.lastAutosaveAt ? `// ${new Date(recipe.lastAutosaveAt).toLocaleTimeString('en-GB', { hour12: false })}` : '// ' + i18n.t('PENDING')}
					</div>
				</div>

				<div class="list-head">
					<span class="section-title">{i18n.t('LOCAL ARCHIVE')}</span>
					<span class="list-count">{recipe.saved.length.toString().padStart(2, '0')}</span>
				</div>
				<div class="saved-list">
					{#each recipe.saved as entry (entry.id)}
						<div class="saved-item" class:current={entry.id === recipe.id}>
							<div class="si-top">
								<span class="si-name">{entry.name || i18n.t('UNTITLED REFINEMENT')}</span>
								<span class="si-date">{updatedLabel(entry)}</span>
							</div>
							<div class="si-code">{summaryDesignation(entry)}</div>
							<div class="si-meta">
								<span>{entry.classified.toLocaleString()} {i18n.t('FILED')}</span>
								<span>{entry.binCounts.malice} M</span>
								<span>{entry.binCounts.dread} D</span>
								<span>{entry.binCounts.woe} W</span>
								<span>{entry.binCounts.frolic} F</span>
							</div>
							<div class="si-actions">
								{#if entry.id === recipe.id}
									<button type="button" class="btn small" disabled>{i18n.t('CURRENT')}</button>
								{:else if loadConfirm === entry.id}
									<button type="button" class="btn small danger" onclick={() => { loadConfirm = null; void loadSaved(entry.id); }}>{i18n.t('CONFIRM LOAD')}</button>
									<button type="button" class="btn small quiet" onclick={() => (loadConfirm = null)}>{i18n.t('NO')}</button>
								{:else}
									<button type="button" class="btn small" onclick={() => (loadConfirm = entry.id)}>{i18n.t('LOAD')}</button>
								{/if}
								{#if deleteConfirm === entry.id}
									<button type="button" class="btn small danger" onclick={() => void deleteSaved(entry.id)}>{i18n.t('DELETE')}</button>
									<button type="button" class="btn small quiet" onclick={() => (deleteConfirm = null)}>{i18n.t('NO')}</button>
								{:else}
									<button type="button" class="btn small quiet" onclick={() => (deleteConfirm = entry.id)}>{i18n.t('DEL')}</button>
								{/if}
							</div>
						</div>
					{:else}
						<div class="empty-archive">
							<span>{i18n.t('NO SAVED FIELDS.')}</span>
							<span>{i18n.t('File a recipe, name it, and commit it to the local archive.')}</span>
						</div>
					{/each}
				</div>

				<div class="archive-foot">
					<span>{i18n.t('RECIPES CONTAIN ADDRESSES, BIN ASSIGNMENTS, MULTIPLIERS, AND MODEL PIN ONLY.')}</span>
					<span>{i18n.t('NO MODEL WEIGHTS ARE DUPLICATED.')}</span>
				</div>
			</aside>

			<main class="archive-main">
				<section class="tech-panel main-card">
					<div class="card-head">
						<h3 class="section-title">{i18n.t('FIELD IDENTITY')}</h3>
						<span class="card-meta">{i18n.t('MODEL')} {MODEL_SPEC.displayName} // {MODEL_SPEC.quant}</span>
					</div>
					<div class="identity-grid">
						<label class="field-label">
							<span>{i18n.t('RECIPE NAME')}</span>
							<input
								class="term-input"
								type="text"
								maxlength="72"
								placeholder={i18n.t('Untitled Refinement')}
								bind:value={recipe.name}
								oninput={() => recipe.scheduleAutosave()}
							/>
						</label>
						<label class="field-label">
							<span>{i18n.t('DESCRIPTION / OPTIONAL')}</span>
							<textarea
								class="term-input desc-input"
								maxlength="512"
								rows="2"
								placeholder={i18n.t('What is being refined?')}
								bind:value={recipe.description}
								oninput={() => recipe.scheduleAutosave()}
							></textarea>
						</label>
					</div>
					<div class="recipe-numbers">
						<div><span>{i18n.t('MALICE')}</span><b>{recipe.counts.malice}</b><small>0.00×</small></div>
						<div><span>{i18n.t('DREAD')}</span><b>{recipe.counts.dread}</b><small>{recipe.effectiveBins.dread.toFixed(2)}×</small></div>
						<div><span>{i18n.t('WOE')}</span><b>{recipe.counts.woe}</b><small>{recipe.effectiveBins.woe.toFixed(2)}×</small></div>
						<div><span>{i18n.t('FROLIC')}</span><b>{recipe.counts.frolic}</b><small>{recipe.effectiveBins.frolic.toFixed(2)}×</small></div>
						<div><span>{i18n.t('UNBINNED / ACCEPTABLE')}</span><b>{recipe.counts.unbinned.toLocaleString()}</b><small>1.00×</small></div>
						<div><span>{i18n.t('GLOBAL INFLUENCE')}</span><b>{recipe.intensity.toFixed(2)}×</b><small>{i18n.t('BASE')} {recipe.bins.dread.toFixed(2)} / {recipe.bins.woe.toFixed(2)}</small></div>
					</div>
					<div class="identity-actions">
						<button type="button" class="btn small primary" onclick={() => void saveCurrent()}>{i18n.t('SAVE WORKING FIELD')}</button>
						<span class="identity-hint">{i18n.t('FIELD')} {designation} · {TOTAL_NEURONS.toLocaleString()} {i18n.t('NODE CAPACITY')}</span>
					</div>
				</section>

				<div class="transfer-grid">
					<section class="tech-panel main-card">
						<div class="card-head">
							<h3 class="section-title">{i18n.t('SHARE / EXPORT')}</h3>
							<span class="card-meta">{i18n.t('NO WEIGHTS')}</span>
						</div>
						<p class="card-copy">
							{i18n.t('Generate a deterministic transfer code containing the model pin, bin multipliers, neuron addresses, intervention states, and overrides. The code is compressed and self-contained.')}
						</p>
						<div class="action-line">
							<button type="button" class="btn small primary" onclick={() => void generateShare()} disabled={shareBusy}>
								{shareBusy ? i18n.t('ENCODING…') : i18n.t('GENERATE SHARE CODE')}
							</button>
							<button type="button" class="btn small" onclick={downloadShareFile} disabled={!shareCode}>{i18n.t('DOWNLOAD .NRF')}</button>
						</div>
						{#if shareError}
							<div class="code-error">{shareError.toUpperCase()}</div>
						{/if}
						{#if shareCode}
							<div class="share-meta">
								<span>{i18n.t('CODE')} {shareCode.length.toLocaleString()} CH</span>
								<span>{codeLengthLabel(shareCode.length)}</span>
								<span>{i18n.t('PAYLOAD')} {shareBytes.toLocaleString()} B</span>
								<span>HASH {shareHash}</span>
							</div>
							<textarea class="term-input code-box" readonly rows="4" value={shareCode} aria-label={i18n.t('Recipe share code')}></textarea>
							<div class="action-line">
								<button type="button" class="btn small" onclick={() => copyText(shareCode, 'code')}>
									{copied === 'code' ? i18n.t('COPIED') : i18n.t('COPY CODE')}
								</button>
								<button type="button" class="btn small" onclick={copyShareUrl}>{i18n.t('COPY URL')}</button>
								<span class="share-warning">
									{shareCode.length > 48_000
										? i18n.t('LARGE CODE — USE THE .NRF FILE OR URL FRAGMENT')
										: i18n.t('RECIPIENT MUST HAVE THE MATCHING MODEL PIN')}
								</span>
							</div>
						{:else}
							<div class="empty-code">
								{i18n.t('NO TRANSFER CODE GENERATED. THE CURRENT FIELD IS AUTOSAVED LOCALLY REGARDLESS.')}
							</div>
						{/if}
					</section>

					<section class="tech-panel main-card">
						<div class="card-head">
							<h3 class="section-title">{i18n.t('IMPORT / RECONSTRUCT')}</h3>
							<span class="card-meta">{i18n.t('PIN MATCH REQUIRED')}</span>
						</div>
						<p class="card-copy">
							{i18n.t('Paste a code or URL, or load a downloaded .nrf file. The imported field replaces the working field after validation.')}
						</p>
						<textarea
							class="term-input code-box import-box"
							rows="3"
							placeholder="NR2.eyJ…"
							bind:value={importText}
							aria-label={i18n.t('Paste recipe code')}
						></textarea>
						<div class="action-line">
							<button type="button" class="btn small primary" onclick={() => void decodeImport()} disabled={importBusy}>
								{importBusy ? i18n.t('DECODING…') : i18n.t('DECODE / PREVIEW')}
							</button>
							<button type="button" class="btn small" onclick={() => fileInput?.click()}>{i18n.t('LOAD FILE')}</button>
							<input bind:this={fileInput} type="file" accept=".nrf,.json,application/json" hidden onchange={handleFile} />
							<button
								type="button"
								class="btn small quiet"
								onclick={() => {
									importText = '';
									importPreview = null;
									importError = null;
								}}
							>{i18n.t('CLEAR')}</button>
						</div>
						{#if importError}
							<div class="code-error">{importError}</div>
						{/if}
						{#if importPreview}
							<div class="import-preview" class:mismatch={importMismatch}>
								<div class="ip-head">
									<span class="ip-label">{i18n.t('DECODED')} // {importSource}</span>
									{#if importHash}<span class="ip-hash">HASH {importHash}</span>{/if}
								</div>
								<div class="ip-name">{importPreview.name || i18n.t('UNTITLED REFINEMENT')}</div>
								{#if importPreview.description}<div class="ip-desc">{importPreview.description}</div>{/if}
								<div class="ip-grid">
									<span>{i18n.t('MODEL')}</span><b>{importPreview.model.id} / {importPreview.model.quant}</b>
									<span>{i18n.t('REVISION')}</span><b>{importPreview.model.revision.slice(0, 12)}…</b>
									<span>{i18n.t('FILED')}</span><b>{importPreview.neurons.length.toLocaleString()} {i18n.t('NODES')}</b>
									<span>{i18n.t('MULTIPLIERS')}</span><b>D {importPreview.bins.dread.toFixed(2)} · W {importPreview.bins.woe.toFixed(2)} · F {importPreview.bins.frolic.toFixed(2)} · {i18n.t('GLOBAL')} {importPreview.intensity.toFixed(2)}×</b>
								</div>
								{#if importMismatch}
									<div class="ip-warning">
										{i18n.t('MODEL PIN MISMATCH. THIS FIELD WAS CREATED FOR A DIFFERENT MODEL VERSION AND CANNOT BE LOADED INTO THE PINNED RUNTIME. LOAD THE MATCHING ARTIFACT FIRST.')}
									</div>
								{/if}
								<div class="ip-actions">
									<button type="button" class="btn small primary" onclick={loadPreview} disabled={importMismatch}>
										{i18n.t('LOAD INTO WORKING FIELD')}
									</button>
									<button
										type="button"
										class="btn small quiet"
										onclick={() => {
											importPreview = null;
										}}
									>{i18n.t('CANCEL')}</button>
								</div>
							</div>
						{/if}
					</section>
				</div>

				<section class="tech-panel protocol-card">
					<div class="protocol-head">
						<h3 class="section-title">{i18n.t('TRANSFER PROTOCOL')}</h3>
						<span class="card-meta">{i18n.t('DETERMINISTIC RECONSTRUCTION')}</span>
					</div>
					<div class="protocol-grid">
						<div>
							<span class="p-index">01</span>
							<b>{i18n.t('CODE')}</b>
							<p>{i18n.t('A compressed, self-contained payload. Short for targeted selections; larger for a fully filed field.')}</p>
						</div>
						<div>
							<span class="p-index">02</span>
							<b>{i18n.t('URL FRAGMENT')}</b>
							<p>{i18n.t('Copies the complete field into a shareable link. The recipient still needs the pinned model artifact.')}</p>
						</div>
						<div>
							<span class="p-index">03</span>
							<b>{i18n.t('.NRF FILE')}</b>
							<p>{i18n.t('A portable local export with a content hash. Imports are validated before the working field is replaced.')}</p>
						</div>
					</div>
					<div class="protocol-note">
						{i18n.t('A recipe describes neuron addresses, classifications, per-neuron overrides, bin multipliers, and the exact model pin. It does not contain model weights, activations, or conversation data.')}
					</div>
				</section>

				<div class="archive-note">
					<span>{i18n.t('MODEL PIN')} {MODEL_SPEC.id} / {MODEL_SPEC.quant} / {MODEL_SPEC.revision.slice(0, 12)}</span>
					<span>{i18n.t('RECIPES ARE LOCAL · SHARE CODES ARE PORTABLE · WEIGHTS ARE NEVER INCLUDED')}</span>
				</div>			</main>
		</div>
	</div>
</div>

<style>
	.recipe-panel {
		width: min(1240px, 100%);
	}
	.recipe-panel:focus {
		outline: none;
	}
	.archive-model {
		font-size: 7px;
		letter-spacing: 0.08em;
		color: var(--text-faint);
		border-left: 1px solid var(--line);
		padding-left: 12px;
	}
	.archive-grid {
		display: grid;
		grid-template-columns: 318px minmax(0, 1fr);
		min-height: 560px;
	}
	.archive-list {
		border-right: 1px solid var(--line);
		padding: 11px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		background: rgba(2, 8, 6, 0.25);
	}
	.working-card {
		padding: 9px 10px;
		background: rgba(7, 20, 16, 0.4);
	}
	.wc-head {
		display: flex;
		justify-content: space-between;
		gap: 8px;
	}
	.wc-code {
		font-size: 7px;
		color: var(--phosphor-dim);
	}
	.wc-name {
		margin: 5px 0 7px;
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 600;
		color: var(--phosphor);
		line-height: 1.2;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.wc-stats {
		display: flex;
		gap: 12px;
		font-size: 7px;
		letter-spacing: 0.04em;
		color: var(--text-faint);
	}
	.wc-stats b {
		color: var(--text-dim);
		font-weight: 400;
	}
	.wc-actions {
		display: flex;
		gap: 4px;
		margin-top: 8px;
	}
	.autosave {
		margin-top: 7px;
		font-size: 6px;
		letter-spacing: 0.09em;
		color: var(--text-faint);
	}
	.inline-confirm {
		display: flex;
		flex-direction: column;
		gap: 5px;
		margin-top: 7px;
		padding: 6px;
		border: 1px solid rgba(242, 123, 118, 0.3);
		font-size: 7px;
		line-height: 1.4;
		color: var(--signal-red);
	}
	.inline-confirm > div {
		display: flex;
		gap: 4px;
	}
	.list-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		margin-top: 4px;
	}
	.list-head .section-title {
		margin: 0;
	}
	.list-count {
		font-size: 8px;
		color: var(--text-faint);
	}
	.saved-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding-right: 2px;
	}
	.saved-item {
		border: 1px solid var(--line-faint);
		padding: 7px 8px;
		background: rgba(3, 10, 8, 0.35);
	}
	.saved-item.current {
		border-color: var(--line);
		background: rgba(124, 243, 225, 0.045);
	}
	.si-top {
		display: flex;
		justify-content: space-between;
		gap: 6px;
	}
	.si-name {
		font-size: 9px;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.si-date {
		font-size: 7px;
		color: var(--text-faint);
		white-space: nowrap;
	}
	.si-code {
		font-size: 7px;
		color: var(--phosphor-faint);
		margin-top: 2px;
	}
	.si-meta {
		display: flex;
		gap: 8px;
		font-size: 7px;
		color: var(--text-faint);
		margin-top: 5px;
	}
	.si-actions {
		display: flex;
		gap: 3px;
		margin-top: 6px;
	}
	.empty-archive {
		display: flex;
		flex-direction: column;
		gap: 4px;
		border: 1px dashed var(--line);
		padding: 14px;
		font-size: 8px;
		line-height: 1.5;
		color: var(--text-faint);
	}
	.archive-foot {
		border-top: 1px solid var(--line-faint);
		padding-top: 6px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 6px;
		line-height: 1.5;
		letter-spacing: 0.04em;
		color: var(--text-faint);
	}

	.archive-main {
		padding: 11px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.main-card {
		padding: 10px 11px;
	}
	.card-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 8px;
	}
	.card-head .section-title {
		margin: 0;
	}
	.card-meta {
		font-size: 7px;
		letter-spacing: 0.05em;
		color: var(--text-faint);
		white-space: nowrap;
	}
	.identity-grid {
		display: grid;
		grid-template-columns: 1fr 1.2fr;
		gap: 8px;
	}
	.field-label {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.field-label > span {
		font-size: 7px;
		letter-spacing: 0.09em;
		color: var(--text-faint);
	}
	.term-input {
		font-size: 10px;
	}
	.desc-input {
		resize: vertical;
	}
	.recipe-numbers {
		display: flex;
		border-block: 1px solid var(--line-faint);
		margin: 9px 0 8px;
	}
	.recipe-numbers > div {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 5px 8px;
		border-right: 1px solid var(--line-faint);
	}
	.recipe-numbers > div:last-child {
		border-right: 0;
	}
	.recipe-numbers span {
		font-size: 6px;
		letter-spacing: 0.09em;
		color: var(--text-faint);
	}
	.recipe-numbers b {
		font-size: 12px;
		font-weight: 400;
		color: var(--text);
	}
	.recipe-numbers small {
		font-size: 7px;
		color: var(--phosphor-dim);
	}
	.identity-actions {
		display: flex;
		align-items: center;
		gap: 9px;
	}
	.identity-hint {
		font-size: 7px;
		color: var(--text-faint);
	}
	.transfer-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.protocol-card {
		padding: 9px 11px;
		margin-top: 0;
	}
	.protocol-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 7px;
	}
	.protocol-head .section-title {
		margin: 0;
	}
	.protocol-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 12px;
	}
	.protocol-grid > div {
		display: grid;
		grid-template-columns: 16px 1fr;
		gap: 2px 6px;
		align-items: baseline;
	}
	.p-index {
		font-size: 8px;
		color: var(--phosphor-dim);
		border-top: 1px solid var(--phosphor-faint);
		padding-top: 1px;
	}
	.protocol-grid b {
		font-size: 7px;
		letter-spacing: 0.1em;
		color: var(--text-dim);
		font-weight: 500;
	}
	.protocol-grid p {
		grid-column: 2;
		margin: 0;
		font-size: 7px;
		line-height: 1.55;
		color: var(--text-faint);
	}
	.protocol-note {
		border-top: 1px solid var(--line-faint);
		margin-top: 8px;
		padding-top: 6px;
		font-size: 7px;
		line-height: 1.5;
		color: var(--text-faint);
	}
	.card-copy {
		font-size: 8px;
		line-height: 1.6;
		color: var(--text-faint);
		margin: 0 0 8px;
	}
	.action-line {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}
	.code-box {
		margin-top: 7px;
		font-size: 8px;
		line-height: 1.45;
		word-break: break-all;
		color: var(--text-dim);
		background: rgba(0, 0, 0, 0.28);
	}
	.import-box {
		color: var(--phosphor-mid);
	}
	.share-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 8px;
		font-size: 7px;
		letter-spacing: 0.03em;
		color: var(--text-faint);
	}
	.share-warning {
		margin-left: auto;
		font-size: 7px;
		color: var(--signal-amber);
	}
	.empty-code {
		margin-top: 8px;
		padding: 10px;
		border: 1px dashed var(--line-faint);
		font-size: 7px;
		line-height: 1.5;
		color: var(--text-faint);
	}
	.code-error {
		margin-top: 7px;
		font-size: 8px;
		line-height: 1.5;
		color: var(--signal-red);
		border-left: 1px solid var(--signal-red);
		padding-left: 7px;
		word-break: break-word;
	}
	.import-preview {
		margin-top: 8px;
		border: 1px solid var(--line);
		padding: 8px;
		background: rgba(3, 12, 9, 0.6);
	}
	.import-preview.mismatch {
		border-color: rgba(242, 123, 118, 0.35);
	}
	.ip-head {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		font-size: 7px;
		color: var(--text-faint);
	}
	.ip-label {
		color: var(--phosphor-dim);
	}
	.ip-hash {
		color: var(--text-faint);
	}
	.ip-name {
		font-family: var(--font-display);
		font-size: 12px;
		color: var(--phosphor);
		margin: 4px 0;
	}
	.ip-desc {
		font-size: 8px;
		color: var(--text-faint);
		margin-bottom: 5px;
	}
	.ip-grid {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 2px 8px;
		font-size: 7px;
	}
	.ip-grid span {
		color: var(--text-faint);
	}
	.ip-grid b {
		font-weight: 400;
		color: var(--text-dim);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ip-warning {
		margin-top: 7px;
		border: 1px solid rgba(242, 123, 118, 0.3);
		padding: 5px 6px;
		font-size: 7px;
		line-height: 1.5;
		color: var(--signal-red);
	}
	.ip-actions {
		display: flex;
		gap: 4px;
		margin-top: 7px;
	}
	.archive-note {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		border-top: 1px solid var(--line-faint);
		padding-top: 6px;
		font-size: 6px;
		letter-spacing: 0.04em;
		color: var(--text-faint);
		margin-top: auto;
	}
	@media (max-width: 980px) {
		.archive-grid {
			grid-template-columns: 260px minmax(0, 1fr);
		}
		.transfer-grid {
			grid-template-columns: 1fr;
		}
		.identity-grid {
			grid-template-columns: 1fr;
		}
		.recipe-numbers {
			flex-wrap: wrap;
		}
		.recipe-numbers > div {
			min-width: 25%;
		}
		.protocol-grid {
			grid-template-columns: 1fr;
			gap: 6px;
		}
	}
	@media (max-width: 760px) {
		.archive-grid {
			grid-template-columns: 1fr;
		}
		.archive-list {
			border-right: 0;
			border-bottom: 1px solid var(--line);
		}
		.archive-model {
			display: none;
		}
		.recipe-numbers > div {
			min-width: 50%;
			border-bottom: 1px solid var(--line-faint);
		}
	}
</style>
