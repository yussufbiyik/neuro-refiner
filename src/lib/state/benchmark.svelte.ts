import { BENCHMARK_PROMPTS, BENCHMARK_SETTINGS, type BenchmarkPrompt } from '#lib/data/benchmarkPrompts';
import type { ChatMessage, GenerationResult } from '#lib/inference/types';
import { MODEL_SPEC, SYSTEM_PROMPT } from '#lib/core/constants';
import type { RecipeSummary } from '#lib/recipes/schema';
import { app } from './app.svelte';
import { model } from './model.svelte';
import { recipe } from './recipe.svelte';
import { vibe } from './vibe.svelte';
import { i18n } from '#lib/i18n/i18n.svelte';

export interface BenchmarkCell {
	text: string;
	tokenIds: number[];
	promptTokens: number;
	completionTokens: number;
	prefillMs: number;
	generationMs: number;
	tokensPerSecond: number;
	stopReason: GenerationResult['stopReason'];
}

export type BenchmarkRowStatus = 'idle' | 'baseline' | 'edited' | 'done' | 'error' | 'aborted';

export interface BenchmarkRow {
	prompt: BenchmarkPrompt;
	status: BenchmarkRowStatus;
	baseline: BenchmarkCell | null;
	edited: BenchmarkCell | null;
	error: string | null;
	startedAt: number | null;
	finishedAt: number | null;
}

function freshRows(): BenchmarkRow[] {
	return BENCHMARK_PROMPTS.map((prompt) => ({
		prompt,
		status: 'idle',
		baseline: null,
		edited: null,
		error: null,
		startedAt: null,
		finishedAt: null
	}));
}

export interface BenchmarkSummary {
	completed: number;
	total: number;
	meanDivergence: number | null;
	meanLengthDelta: number | null;
	baselineMs: number | null;
	editedMs: number | null;
}

function lcsLength<T>(a: ArrayLike<T>, b: ArrayLike<T>): number {
	const n = a.length;
	const m = b.length;
	if (!n || !m) return 0;
	let previous = new Uint32Array(m + 1);
	let current = new Uint32Array(m + 1);
	for (let i = 1; i <= n; i++) {
		for (let j = 1; j <= m; j++) {
			current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
		}
		const swap = previous;
		previous = current;
		current = swap;
		current.fill(0);
	}
	return previous[m];
}

export function tokenDivergence(a: number[], b: number[]): number {
	if (!a.length && !b.length) return 0;
	return 1 - lcsLength(a, b) / Math.max(a.length, b.length);
}

export function wordDivergence(a: string, b: string): number {
	const aw = a.trim().split(/\s+/).filter(Boolean);
	const bw = b.trim().split(/\s+/).filter(Boolean);
	if (!aw.length && !bw.length) return 0;
	return 1 - lcsLength(aw, bw) / Math.max(aw.length, bw.length);
}

type CellTarget = 'baseline' | 'edited';

class BenchmarkStore {
	rows = $state<BenchmarkRow[]>(freshRows());
	running = $state(false);
	liveStream = $state(true);
	highlightChanges = $state(true);
	runStartedAt = $state<number | null>(null);
	runFinishedAt = $state<number | null>(null);
	runRecipe = $state<RecipeSummary | null>(null);
	completedCount = $state(0);
	currentLabel = $state(i18n.t('IDLE'));
	abortController: AbortController | null = null;
	lastDivergence: number | null = null;
	lastError: string | null = null;

	get settingsLabel() {
		return `GREEDY Δ TEMP ${BENCHMARK_SETTINGS.temperature.toFixed(2)} · ${BENCHMARK_SETTINGS.maxNewTokens} TOKENS · NO PENALTY`;
	}

	get summary(): BenchmarkSummary {
		const done = this.rows.filter((row) => row.status === 'done' && row.baseline && row.edited);
		const divergences: number[] = [];
		const deltas: number[] = [];
		const baseTimes: number[] = [];
		const editTimes: number[] = [];
		for (const row of done) {
			divergences.push(tokenDivergence(row.baseline!.tokenIds, row.edited!.tokenIds));
			deltas.push(row.edited!.text.length - row.baseline!.text.length);
			baseTimes.push(row.baseline!.generationMs);
			editTimes.push(row.edited!.generationMs);
		}
		const mean = (values: number[]) =>
			values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
		return {
			completed: done.length,
			total: this.rows.length,
			meanDivergence: mean(divergences),
			meanLengthDelta: mean(deltas),
			baselineMs: mean(baseTimes),
			editedMs: mean(editTimes)
		};
	}

	get busy() {
		return this.running;
	}

	get recipeIsEmpty() {
		return recipe.isEmpty;
	}

		reset() {
		if (this.running) this.stop();
		this.rows = freshRows();
		this.runStartedAt = null;
		this.runFinishedAt = null;
		this.runRecipe = null;
		this.completedCount = 0;
		this.currentLabel = i18n.t('IDLE');
		this.lastError = null;
	}

	private makeRequest(prompt: string): ChatMessage[] {
		return [
			{ role: 'system', content: SYSTEM_PROMPT },
			{ role: 'user', content: prompt }
		];
	}

	async runAll() {
		if (this.running) return;
		if (!model.requireRuntime()) return;
		await vibe.pause();
		if (!model.acquire('benchmark')) {
			app.notify(i18n.t('ANOTHER INFERENCE TASK IS ACTIVE'), 'warn');
			return;
		}
		this.running = true;
		this.abortController = new AbortController();
		this.rows = freshRows();
		this.runStartedAt = performance.now();
		this.runFinishedAt = null;
		this.completedCount = 0;
		this.lastError = null;
		this.runRecipe = recipe.summary();
		const scales = recipe.buildScales();
		const signal = this.abortController.signal;
		this.currentLabel = i18n.t('RUNNING');
		try {
			for (const row of this.rows) {
				if (signal.aborted) break;
				await this.executeRow(row, scales, signal);
			}
		} finally {
			this.running = false;
			this.runFinishedAt = performance.now();
			this.currentLabel = signal.aborted ? i18n.t('HALTED') : i18n.t('COMPLETE');
			this.lastDivergence = this.summary.meanDivergence;
			this.abortController = null;
			model.release('benchmark');
			vibe.resume();
		}
	}

	async runOne(id: string) {
		if (this.running) return;
		if (!model.requireRuntime()) return;
		await vibe.pause();
		if (!model.acquire('benchmark')) {
			app.notify(i18n.t('ANOTHER INFERENCE TASK IS ACTIVE'), 'warn');
			return;
		}
		const row = this.rows.find((entry) => entry.prompt.id === id);
		if (!row) {
			model.release('benchmark');
			vibe.resume();
			return;
		}
		this.running = true;
		this.abortController = new AbortController();
		row.status = 'idle';
		row.baseline = null;
		row.edited = null;
		row.error = null;
		row.startedAt = null;
		row.finishedAt = null;
		this.runStartedAt = this.runStartedAt ?? performance.now();
		this.currentLabel = i18n.t('PROMPT {index} / RERUN', { index: String(row.prompt.index).padStart(2, '0') });
		this.runRecipe = recipe.summary();
		const scales = recipe.buildScales();
		try {
			await this.executeRow(row, scales, this.abortController.signal);
		} finally {
			this.running = false;
			this.runFinishedAt = performance.now();
			this.currentLabel = this.abortController.signal.aborted ? i18n.t('HALTED') : i18n.t('COMPLETE');
			this.lastDivergence = this.summary.meanDivergence;
			this.abortController = null;
			model.release('benchmark');
			vibe.resume();
		}
	}

	private async executeRow(row: BenchmarkRow, scales: Float32Array, signal: AbortSignal) {
		row.startedAt = performance.now();
		row.status = 'baseline';
		row.error = null;
		const request = this.makeRequest(row.prompt.prompt);
		this.currentLabel = i18n.t('PROMPT {index} // BASELINE', { index: String(row.prompt.index).padStart(2, '0') });
		try {
			row.baseline = await this.generateCell(request, null, 'baseline', row, signal);
			if (signal.aborted) {
				row.status = 'aborted';
				row.finishedAt = performance.now();
				return;
			}
			row.status = 'edited';
			this.currentLabel = i18n.t('PROMPT {index} // EDITED', { index: String(row.prompt.index).padStart(2, '0') });
			row.edited = await this.generateCell(request, scales, 'edited', row, signal);
			if (signal.aborted) {
				row.status = 'aborted';
			} else {
				row.status = 'done';
				this.completedCount = this.rows.filter((r) => r.status === 'done').length;
			}
		} catch (error) {
			row.status = signal.aborted ? 'aborted' : 'error';
			row.error = error instanceof Error ? error.message : String(error);
			this.lastError = row.error;
		} finally {
			row.finishedAt = performance.now();
		}
	}

	private async generateCell(
		request: ChatMessage[],
		scales: Float32Array | null,
		target: CellTarget,
		row: BenchmarkRow,
		signal: AbortSignal
	): Promise<BenchmarkCell> {
		const placeholder: BenchmarkCell = {
			text: '',
			tokenIds: [],
			promptTokens: 0,
			completionTokens: 0,
			prefillMs: 0,
			generationMs: 0,
			tokensPerSecond: 0,
			stopReason: 'aborted'
		};
		row[target] = placeholder;
		const pending: string[] = [];
		let raf: number | null = null;
		const flush = () => {
			raf = null;
			if (!this.liveStream) {
				pending.length = 0;
				return;
			}
			if (pending.length) {
				const cell = row[target];
				if (cell) cell.text += pending.join('');
				pending.length = 0;
			}
		};
		const result = await model.engine.generate(
			request,
			{
				maxNewTokens: BENCHMARK_SETTINGS.maxNewTokens,
				temperature: BENCHMARK_SETTINGS.temperature,
				topP: BENCHMARK_SETTINGS.topP,
				repetitionPenalty: BENCHMARK_SETTINGS.repetitionPenalty,
				neuronScales: scales
			},
			{
				onPrefill: (done, total) => {
					this.currentLabel = i18n.t('{target} // PREFILL {done}/{total}', {
						target: target === 'baseline' ? i18n.t('BASELINE') : i18n.t('EDITED'),
						done,
						total
					});
				},
				onToken: (text) => {
					if (!this.liveStream) return;
					pending.push(text);
					if (raf === null) raf = requestAnimationFrame(flush);
				},
				onWarning: (message) => app.notify(message, 'warn')
			},
			signal
		);
		if (raf !== null) cancelAnimationFrame(raf);
		return {
			text: result.text,
			tokenIds: result.tokenIds,
			promptTokens: result.promptTokens,
			completionTokens: result.completionTokens,
			prefillMs: result.prefillMs,
			generationMs: result.generationMs,
			tokensPerSecond: result.tokensPerSecond,
			stopReason: result.stopReason
		};
	}

	stop() {
		this.abortController?.abort();
		this.currentLabel = i18n.t('HALTING');
	}

	saveReport() {
		const rows = this.rows
			.filter((row) => row.baseline || row.edited)
			.map((row) => ({
				index: row.prompt.index,
				prompt: row.prompt.prompt,
				category: row.prompt.category,
				status: row.status,
				baseline: row.baseline,
				edited: row.edited,
				tokenDivergence:
					row.baseline && row.edited ? tokenDivergence(row.baseline.tokenIds, row.edited.tokenIds) : null,
				error: row.error
			}));
		const payload = {
			format: 'neuro-refiner.benchmark-report.v1',
			generatedAt: new Date().toISOString(),
			note: 'Divergence is a lexical LCS heuristic. It does not measure semantic behavior.',
			model: {
				id: MODEL_SPEC.id,
				quant: MODEL_SPEC.quant,
				revision: MODEL_SPEC.revision,
				sha256: MODEL_SPEC.sha256
			},
			recipe: this.runRecipe ?? recipe.summary(),
			settings: { ...BENCHMARK_SETTINGS },
			systemPrompt: SYSTEM_PROMPT,
			rows,
			summary: this.summary
		};
		const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `neuro-refiner-benchmark-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.json`;
		document.body.appendChild(anchor);
		anchor.click();
		anchor.remove();
		URL.revokeObjectURL(url);
		app.notify(i18n.t('BENCHMARK REPORT EXPORTED'), 'ok');
	}

	// Alias used by the compact metric views.
	divergence(row: BenchmarkRow): number | null {
		if (row.status !== 'done' || !row.baseline || !row.edited) return null;
		return tokenDivergence(row.baseline.tokenIds, row.edited.tokenIds);
	}

	lengthDelta(row: BenchmarkRow): number | null {
		if (row.status !== 'done' || !row.baseline || !row.edited) return null;
		return row.edited.text.length - row.baseline.text.length;
	}
}

export const benchmark = new BenchmarkStore();
