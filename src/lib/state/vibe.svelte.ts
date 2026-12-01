import {
	LAYERS,
	MODEL_KEY,
	NEURONS_PER_LAYER,
	SYSTEM_PROMPT,
	TOTAL_NEURONS
} from '#lib/core/constants';
import { model } from './model.svelte';
import {
	VIBE_ACTIVATION_PROMPTS,
	VIBE_BEHAVIOR_GROUP_COUNT,
	VIBE_BEHAVIOR_MAX_TOKENS,
	VIBE_BEHAVIOR_PROMPTS,
	VIBE_PROMPT_SET_VERSION,
	VIBE_SUPPRESSION_SCALE
} from '#lib/vibes/prompts';
import { loadVibeProfile, saveVibeProfile } from '#lib/vibes/profileCache';
import {
	VIBE_PROFILE_VERSION,
	vibeProfileKey,
	type NeuronVibeProfile,
	type NeuronVibeVisual
} from '#lib/vibes/types';

export type VibeStatus = 'idle' | 'loading' | 'profiling' | 'ready' | 'paused' | 'error';

const NEUTRAL_VISUAL: NeuronVibeVisual = {
	size: 0,
	weight: 400,
	brightness: 1,
	glow: 0
};

const TOTAL_STEPS =
	VIBE_ACTIVATION_PROMPTS.length +
	VIBE_BEHAVIOR_PROMPTS.length +
	VIBE_BEHAVIOR_GROUP_COUNT * VIBE_BEHAVIOR_PROMPTS.length;

function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}

/**
 * Quantile-map a metric into a compact byte per neuron without sorting the full
 * 81,920-entry field. A deterministic sample supplies the quantile thresholds,
 * and equal values map to the same byte so inactive neurons stay visually quiet.
 */
function rankNormalize(values: Float32Array): Uint8Array {
	const count = values.length;
	const result = new Uint8Array(count);
	if (!count) return result;
	const sampleCount = Math.min(count, 8192);
	const sample = new Float32Array(sampleCount);
	const step = count / sampleCount;
	for (let i = 0; i < sampleCount; i++) {
		sample[i] = values[Math.min(count - 1, Math.floor(i * step))];
	}
	sample.sort();
	const denominator = sampleCount > 1 ? sampleCount - 1 : 1;
	for (let i = 0; i < count; i++) {
		const value = values[i];
		let low = 0;
		let high = sampleCount;
		while (low < high) {
			const mid = (low + high) >>> 1;
			if (sample[mid] < value) low = mid + 1;
			else high = mid;
		}
		result[i] = Math.round((low / denominator) * 255);
	}
	return result;
}

function sequenceDivergence(a: number[], b: number[]): number {
	if (!a.length && !b.length) return 0;
	const rows = a.length;
	const cols = b.length;
	if (!rows || !cols) return 1;
	let previous = new Uint32Array(cols + 1);
	let current = new Uint32Array(cols + 1);
	for (let i = 1; i <= rows; i++) {
		for (let j = 1; j <= cols; j++) {
			current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
		}
		const swap = previous;
		previous = current;
		current = swap;
		current.fill(0);
	}
	return 1 - previous[cols] / Math.max(rows, cols);
}

function mean(values: number[]): number {
	return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

function stdev(values: number[]): number {
	if (values.length < 2) return 0;
	const average = mean(values);
	const variance = mean(values.map((value) => (value - average) ** 2));
	return Math.sqrt(variance);
}

function suppressionMask(group: number): Float32Array {
	const scales = new Float32Array(TOTAL_NEURONS).fill(1);
	for (let layer = 0; layer < LAYERS; layer++) {
		if (layer % VIBE_BEHAVIOR_GROUP_COUNT !== group) continue;
		const base = layer * NEURONS_PER_LAYER;
		for (let neuron = 0; neuron < NEURONS_PER_LAYER; neuron++) {
			scales[base + neuron] = VIBE_SUPPRESSION_SCALE;
		}
	}
	return scales;
}

class VibeStore {
	status = $state<VibeStatus>('idle');
	progress = $state(0);
	profile = $state<NeuronVibeProfile | null>(null);
	revision = $state(0);
	error = $state<string | null>(null);

	private cacheChecked = false;
	private cachePromise: Promise<void> | null = null;
	private running = false;
	private paused = false;
	private abort: AbortController | null = null;
	private activeRun: Promise<void> | null = null;
	private stepsDone = 0;

	get ready() {
		return !!this.profile;
	}

	get label() {
		if (this.status === 'loading') return 'VIBE CACHE';
		if (this.status === 'profiling') return `VIBE ${this.progress}%`;
		if (this.status === 'ready') return 'VIBE READY';
		if (this.status === 'paused') return 'VIBE PAUSED';
		if (this.status === 'error') return 'VIBE OFF';
		return 'VIBE IDLE';
	}

	get detail() {
		if (this.status === 'ready') {
			return `Cached ${this.profile?.promptCount ?? 0}-prompt visual profile. Frequency shapes size, contribution shapes brightness, behavioral specificity shapes glow, and consistency shapes weight. No semantic labels.`;
		}
		if (this.status === 'profiling') {
			return 'Profiling runs in the background. It never blocks the field, chat, or benchmark.';
		}
		if (this.status === 'paused') {
			return 'Profiling paused for active inference and resumes when the engine is free.';
		}
		return 'A lightweight visual identity profile will be built from fixed local probes.';
	}

	visualAt(index: number): NeuronVibeVisual {
		const profile = this.profile;
		if (!profile) return NEUTRAL_VISUAL;
		const frequency = profile.frequency[index] / 255;
		const contribution = profile.contribution[index] / 255;
		const specificity = profile.specificity[index] / 255;
		const consistency = profile.consistency[index] / 255;
		return {
			size: -0.35 + frequency * 1.8,
			weight: 300 + Math.round(consistency * 260),
			brightness: 0.84 + contribution * 0.3,
			glow: specificity
		};
	}

	async ensure() {
		if (!model.isReady || this.running || this.profile || this.status === 'error') return;
		if (!this.cacheChecked) {
			if (!this.cachePromise) {
				this.status = 'loading';
				this.cachePromise = this.loadCache();
			}
			await this.cachePromise;
			this.cachePromise = null;
			if (this.profile) return;
		}
		if (!model.isReady || this.paused || this.running || this.profile) return;
		this.start();
	}

	async pause() {
		this.paused = true;
		this.abort?.abort();
		if (this.activeRun) await this.activeRun;
	}

	resume() {
		if (!this.paused) return;
		this.paused = false;
		if (this.profile) {
			this.status = 'ready';
			return;
		}
		if (this.status === 'paused') this.status = 'idle';
		if (model.isReady && !model.busy && !this.running) this.start();
	}

	private async loadCache() {
		const cached = await loadVibeProfile();
		this.cacheChecked = true;
		if (cached) {
			this.profile = cached;
			this.status = 'ready';
			this.progress = 100;
			this.revision++;
		}
	}

	private start() {
		if (this.running || !model.isReady || this.profile) return;
		this.running = true;
		this.status = 'profiling';
		this.progress = 0;
		this.error = null;
		this.stepsDone = 0;
		this.abort = new AbortController();
		const signal = this.abort.signal;
		this.activeRun = this.run(signal)
			.then(() => undefined)
			.catch((cause) => {
				if (this.paused || signal.aborted) {
					this.status = 'paused';
					return;
				}
				this.error = cause instanceof Error ? cause.message : String(cause);
				this.status = 'error';
			})
			.finally(() => {
				this.running = false;
				this.abort = null;
				this.activeRun = null;
			});
	}

	private async run(signal: AbortSignal) {
		const activation = await this.collectActivationStats(signal);
		this.throwIfPaused(signal);
		const behavior = await this.collectBehaviorStats(signal, activation.contribution);
		this.throwIfPaused(signal);
		const consistency = new Float32Array(TOTAL_NEURONS);
		for (let i = 0; i < TOTAL_NEURONS; i++) {
			consistency[i] =
				0.55 * activation.activationConsistency[i] + 0.45 * behavior.behaviorConsistency[i];
		}

		const profile: NeuronVibeProfile = {
			key: vibeProfileKey(),
			modelKey: MODEL_KEY,
			algorithm: VIBE_PROFILE_VERSION,
			promptSet: VIBE_PROMPT_SET_VERSION,
			promptCount: VIBE_ACTIVATION_PROMPTS.length,
			behaviorPrompts: VIBE_BEHAVIOR_PROMPTS.length,
			createdAt: new Date().toISOString(),
			frequency: rankNormalize(activation.frequency),
			magnitude: rankNormalize(activation.magnitude),
			variance: rankNormalize(activation.variance),
			contribution: rankNormalize(activation.contribution),
			specificity: rankNormalize(behavior.specificity),
			consistency: rankNormalize(consistency)
		};
		this.profile = profile;
		this.progress = 100;
		this.status = 'ready';
		this.revision++;
		try {
			await saveVibeProfile(profile);
		} catch {
			// A profile is useful even when browser storage rejects the cache.
		}
	}

	private async collectActivationStats(signal: AbortSignal) {
		const frequencyRaw = new Float32Array(TOTAL_NEURONS);
		const sumAbs = new Float32Array(TOTAL_NEURONS);
		const sumSquares = new Float32Array(TOTAL_NEURONS);
		const sumContribution = new Float32Array(TOTAL_NEURONS);
		const prompts = VIBE_ACTIVATION_PROMPTS.length;

		for (const prompt of VIBE_ACTIVATION_PROMPTS) {
			this.throwIfPaused(signal);
			const raw = await model.engine.calibrateNeuronField(prompt, signal);
			this.throwIfPaused(signal);
			if (raw.length !== TOTAL_NEURONS) throw new Error('Profiling returned the wrong field size.');
			for (let layer = 0; layer < LAYERS; layer++) {
				const base = layer * NEURONS_PER_LAYER;
				let totalAbs = 0;
				for (let neuron = 0; neuron < NEURONS_PER_LAYER; neuron++) {
					const value = raw[base + neuron];
					totalAbs += Number.isFinite(value) ? Math.abs(value) : 0;
				}
				const activeThreshold = (totalAbs / NEURONS_PER_LAYER) * 0.35;
				const layerTotal = totalAbs > 1e-9 ? totalAbs : 1;
				for (let neuron = 0; neuron < NEURONS_PER_LAYER; neuron++) {
					const index = base + neuron;
					const value = Number.isFinite(raw[index]) ? Math.abs(raw[index]) : 0;
					if (value > activeThreshold) frequencyRaw[index] += 1;
					sumAbs[index] += value;
					sumSquares[index] += value * value;
					sumContribution[index] += value / layerTotal;
				}
			}
			this.advance();
		}

		const frequency = new Float32Array(TOTAL_NEURONS);
		const magnitude = new Float32Array(TOTAL_NEURONS);
		const variance = new Float32Array(TOTAL_NEURONS);
		const contribution = new Float32Array(TOTAL_NEURONS);
		const activationConsistency = new Float32Array(TOTAL_NEURONS);
		for (let i = 0; i < TOTAL_NEURONS; i++) {
			const avg = sumAbs[i] / prompts;
			const square = sumSquares[i] / prompts;
			const varValue = Math.max(0, square - avg * avg);
			const deviation = Math.sqrt(varValue);
			frequency[i] = frequencyRaw[i] / prompts;
			magnitude[i] = avg;
			variance[i] = deviation;
			contribution[i] = sumContribution[i] / prompts;
			activationConsistency[i] = avg > 1e-6 ? clamp01(1 - deviation / (avg + deviation)) : 0;
		}
		return { frequency, magnitude, variance, contribution, activationConsistency };
	}

	private async collectBehaviorStats(
		signal: AbortSignal,
		contributionRaw: Float32Array
	): Promise<{ specificity: Float32Array; behaviorConsistency: Float32Array }> {
		const prompts = VIBE_BEHAVIOR_PROMPTS;
		const baselines: number[][] = [];
		for (const prompt of prompts) {
			this.throwIfPaused(signal);
			const result = await model.engine.generate(
				[
					{ role: 'system', content: SYSTEM_PROMPT },
					{ role: 'user', content: prompt }
				],
				{
					maxNewTokens: VIBE_BEHAVIOR_MAX_TOKENS,
					temperature: 0,
					topP: 1,
					repetitionPenalty: 1,
					neuronScales: null
				},
				{},
				signal
			);
			if (signal.aborted) throw new Error('VIBE_PROFILE_PAUSED');
			baselines.push(result.tokenIds);
			this.advance();
		}

		const groupDivergence = new Float32Array(VIBE_BEHAVIOR_GROUP_COUNT);
		const groupConsistency = new Float32Array(VIBE_BEHAVIOR_GROUP_COUNT);
		for (let group = 0; group < VIBE_BEHAVIOR_GROUP_COUNT; group++) {
			const scales = suppressionMask(group);
			const divergences: number[] = [];
			for (let p = 0; p < prompts.length; p++) {
				this.throwIfPaused(signal);
				const result = await model.engine.generate(
					[
						{ role: 'system', content: SYSTEM_PROMPT },
						{ role: 'user', content: prompts[p] }
					],
					{
						maxNewTokens: VIBE_BEHAVIOR_MAX_TOKENS,
						temperature: 0,
						topP: 1,
						repetitionPenalty: 1,
						neuronScales: scales
					},
					{},
					signal
				);
				if (signal.aborted) throw new Error('VIBE_PROFILE_PAUSED');
				divergences.push(sequenceDivergence(baselines[p], result.tokenIds));
				this.advance();
			}
			const average = mean(divergences);
			groupDivergence[group] = average;
			groupConsistency[group] = clamp01(1 - stdev(divergences) * 2.5);
		}

		const contributionRank = rankNormalize(contributionRaw);
		const specificity = new Float32Array(TOTAL_NEURONS);
		const behaviorConsistency = new Float32Array(TOTAL_NEURONS);
		for (let layer = 0; layer < LAYERS; layer++) {
			const group = layer % VIBE_BEHAVIOR_GROUP_COUNT;
			const base = layer * NEURONS_PER_LAYER;
			for (let neuron = 0; neuron < NEURONS_PER_LAYER; neuron++) {
				const index = base + neuron;
				const contributionShare = contributionRank[index] / 255;
				specificity[index] =
					groupDivergence[group] * (0.55 + 0.45 * contributionShare);
				behaviorConsistency[index] = groupConsistency[group];
			}
		}
		return { specificity, behaviorConsistency };
	}

	private advance() {
		this.stepsDone++;
		this.progress = Math.round((this.stepsDone / TOTAL_STEPS) * 100);
	}

	private throwIfPaused(signal: AbortSignal) {
		if (signal.aborted) throw new Error('VIBE_PROFILE_PAUSED');
	}
}

export const vibe = new VibeStore();
