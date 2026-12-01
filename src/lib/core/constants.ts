/**
 * Static facts about the workstation and the model registry.
 * These values are deliberately centralized so the UI never invents model
 * metadata and the recipe format can bind itself to an exact artifact.
 */
export const MODEL_SPEC = {
	id: 'SmolLM2-360M-Instruct',
	displayName: 'SMOLLM2-360M-INSTRUCT',
	family: 'SmolLM2',
	parameters: '361,821,120',
	repo: 'bartowski/SmolLM2-360M-Instruct-GGUF',
	file: 'SmolLM2-360M-Instruct-Q4_0.gguf',
	revision: '7be6f65f1db715fe5dc5a4634c0d459b4eed42ec',
	quant: 'Q4_0',
	bytes: 229733280,
	sha256: 'c3608933eb6e5763b87f769bda40c204dc158333668c7af214644fe39da58627',
	trainedContext: 8192,
	runtimeContext: 2048,
	layers: 32,
	neuronsPerLayer: 2560,
	heads: 15,
	kvHeads: 5,
	headDim: 64,
	vocab: 49152,
	ropeTheta: 100000,
	rmsEpsilon: 0.00001
} as const;

export const MODEL_KEY = `${MODEL_SPEC.id}|${MODEL_SPEC.quant}|${MODEL_SPEC.revision.slice(0, 12)}`;
export const MODEL_HASH_SHORT = MODEL_SPEC.sha256.slice(0, 12).toUpperCase();
export const MODEL_DOWNLOAD_URL = `https://huggingface.co/${MODEL_SPEC.repo}/resolve/${MODEL_SPEC.revision}/${MODEL_SPEC.file}?download=true`;

export const LAYERS = MODEL_SPEC.layers;
export const NEURONS_PER_LAYER = MODEL_SPEC.neuronsPerLayer;
export const TOTAL_NEURONS = LAYERS * NEURONS_PER_LAYER;
export const FIELD_COLUMNS = 16;
export const FIELD_ROWS = TOTAL_NEURONS / FIELD_COLUMNS;
export const ROW_HEIGHT = 30;

export type NeuronClass = 'unbinned' | 'dread' | 'woe' | 'malice' | 'frolic';
export type BinId = Exclude<NeuronClass, 'unbinned'>;
export type BinIndex = 0 | 1 | 2 | 3 | 4;

export const BIN_INDEX: Record<NeuronClass, BinIndex> = {
	unbinned: 0,
	dread: 1,
	woe: 2,
	malice: 3,
	frolic: 4
};

export const BIN_ORDER: BinId[] = ['malice', 'dread', 'woe', 'frolic'];
export const GLOBAL_BIN_IDS: BinId[] = ['dread', 'woe'];

export interface BinDescriptor {
	id: BinId;
	label: string;
	code: string;
	key: string;
	description: string;
	color: string;
}

export const BINS: Record<BinId, BinDescriptor> = {
	malice: {
		id: 'malice',
		label: 'MALICE',
		code: '03',
		key: 'M',
		description: 'Neurons held at zero influence for this run.',
		color: 'var(--signal-red)'
	},
	dread: {
		id: 'dread',
		label: 'DREAD',
		code: '01',
		key: 'D',
		description: 'Neurons whose influence is sharply reduced.',
		color: 'var(--signal-red)'
	},
	woe: {
		id: 'woe',
		label: 'WOE',
		code: '02',
		key: 'W',
		description: 'Neurons held at partial influence.',
		color: 'var(--signal-amber)'
	},
	frolic: {
		id: 'frolic',
		label: 'FROLIC',
		code: '04',
		key: 'F',
		description: 'Neurons amplified beyond their normal influence.',
		color: 'var(--signal-green)'
	}
};

/** Base effectiveness before the run-wide influence control is applied. */
export const BASE_BIN_MULTIPLIERS: Record<BinId, number> = {
	dread: 0.1,
	woe: 0.5,
	malice: 0,
	frolic: 1.1
};

export interface BinMultipliers {
	dread: number;
	woe: number;
	frolic: number;
}

export const GLOBAL_INFLUENCE_DEFAULT = 1;
export const GLOBAL_INFLUENCE_MAX = 2;
export const MAX_NEURON_MULTIPLIER = 1.5;

export function clampMultiplier(value: number): number {
	if (!Number.isFinite(value)) return 1;
	return Math.min(MAX_NEURON_MULTIPLIER, Math.max(0, Math.round(value * 100) / 100));
}

export function effectiveBinMultipliers(
	bins: BinMultipliers,
	intensity: number
): Record<BinId, number> {
	const global = Math.min(GLOBAL_INFLUENCE_MAX, Math.max(0, intensity));
	return {
		dread: clampMultiplier(bins.dread * global),
		woe: clampMultiplier(bins.woe * global),
		malice: 0,
		frolic: clampMultiplier(bins.frolic)
	};
}

export const SCREEN_KEYS = ['refine', 'chat', 'benchmark'] as const;
export type ScreenId = (typeof SCREEN_KEYS)[number];

export const SYSTEM_PROMPT =
	'You are SmolLM, a helpful AI assistant operating on a local terminal. Answer directly and concisely.';

export function neuronLayer(globalIndex: number): number {
	return Math.floor(globalIndex / NEURONS_PER_LAYER);
}

export function neuronIndex(globalIndex: number): number {
	return globalIndex % NEURONS_PER_LAYER;
}

export function neuronRef(globalIndex: number): string {
	const layer = neuronLayer(globalIndex);
	const index = neuronIndex(globalIndex);
	return `L${String(layer).padStart(2, '0')} N${String(index).padStart(4, '0')}`;
}
