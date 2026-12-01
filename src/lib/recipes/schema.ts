import {
	BASE_BIN_MULTIPLIERS,
	BIN_INDEX,
	effectiveBinMultipliers,
	GLOBAL_INFLUENCE_DEFAULT,
	GLOBAL_INFLUENCE_MAX,
	MODEL_SPEC,
	NEURONS_PER_LAYER,
	TOTAL_NEURONS,
	clampMultiplier,
	type BinId,
	type BinIndex,
	type BinMultipliers
} from '#lib/core/constants';

export const RECIPE_SCHEMA = 'neuro-refiner.recipe.v2' as const;
export const RECIPE_FILE_FORMAT = 'neuro-refiner.recipe' as const;

export interface RecipeModelRef {
	id: string;
	quant: string;
	revision: string;
	sha256: string;
	layers: number;
	neuronsPerLayer: number;
}

export type RecipeBins = BinMultipliers;

/**
 * bin: 0 unbinned / acceptable, 1 dread, 2 woe, 3 malice, 4 frolic.
 * `m` is an optional per-neuron override (0..1.5). Binned neurons inherit the
 * run-wide effective bin multiplier unless they carry an override.
 */
export interface RecipeNeuron {
	i: number;
	b: BinIndex;
	m?: number;
}

export interface Recipe {
	schema: typeof RECIPE_SCHEMA;
	id: string;
	name: string;
	description: string;
	createdAt: string;
	updatedAt: string;
	model: RecipeModelRef;
	bins: RecipeBins;
	intensity: number;
	neurons: RecipeNeuron[];
}

export interface RecipeFile {
	format: typeof RECIPE_FILE_FORMAT;
	version: 2;
	hash?: string;
	recipe: Recipe;
}

export interface RecipeSummary {
	id: string;
	name: string;
	description: string;
	createdAt: string;
	updatedAt: string;
	classified: number;
	malice: number;
	bins: RecipeBins;
	intensity: number;
	binCounts: { dread: number; woe: number; malice: number; frolic: number };
	unbinned: number;
	effect: number;
	modelId: string;
	modelQuant: string;
	modelRevision: string;
}

export function currentRecipeModel(): RecipeModelRef {
	return {
		id: MODEL_SPEC.id,
		quant: MODEL_SPEC.quant,
		revision: MODEL_SPEC.revision,
		sha256: MODEL_SPEC.sha256,
		layers: MODEL_SPEC.layers,
		neuronsPerLayer: MODEL_SPEC.neuronsPerLayer
	};
}

export function createEmptyRecipe(name = ''): Recipe {
	const now = new Date().toISOString();
	return {
		schema: RECIPE_SCHEMA,
		id: cryptoId(),
		name,
		description: '',
		createdAt: now,
		updatedAt: now,
		model: currentRecipeModel(),
		bins: {
			dread: BASE_BIN_MULTIPLIERS.dread,
			woe: BASE_BIN_MULTIPLIERS.woe,
			frolic: BASE_BIN_MULTIPLIERS.frolic
		},
		intensity: GLOBAL_INFLUENCE_DEFAULT,
		neurons: []
	};
}

export function cryptoId(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
	return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function recipeModelKey(model: RecipeModelRef): string {
	return `${model.id}|${model.quant}|${model.revision.slice(0, 12)}`;
}

export function recipeMatchesModel(model: RecipeModelRef): boolean {
	return recipeModelKey(model) === `${MODEL_SPEC.id}|${MODEL_SPEC.quant}|${MODEL_SPEC.revision.slice(0, 12)}`;
}

export function effectiveMultiplierFor(
	neuron: RecipeNeuron,
	bins: RecipeBins,
	intensity: number
): number {
	if (neuron.b === BIN_INDEX.malice) return 0;
	if (typeof neuron.m === 'number') return clampMultiplier(neuron.m);
	const effective = effectiveBinMultipliers(bins, intensity);
	if (neuron.b === BIN_INDEX.dread) return effective.dread;
	if (neuron.b === BIN_INDEX.woe) return effective.woe;
	if (neuron.b === BIN_INDEX.frolic) return effective.frolic;
	return 1;
}

export interface RecipeDensity {
	classified: number;
	modified: number;
	byBin: Record<BinId, number>;
	unbinnedOverrides: number;
	meanEffect: number;
}

export function recipeDensity(
	neurons: RecipeNeuron[],
	bins: RecipeBins,
	intensity: number
): RecipeDensity {
	const byBin: Record<BinId, number> = { dread: 0, woe: 0, malice: 0, frolic: 0 };
	let classified = 0;
	let modified = 0;
	let unbinnedOverrides = 0;
	let sum = 0;
	for (const neuron of neurons) {
		if (neuron.i < 0 || neuron.i >= TOTAL_NEURONS) continue;
		if (neuron.b < 0 || neuron.b > 4) continue;
		if (neuron.b !== BIN_INDEX.unbinned) {
			const id = (['dread', 'woe', 'malice', 'frolic'] as const)[neuron.b - 1];
			byBin[id] += 1;
			classified++;
		} else if (typeof neuron.m === 'number') {
			unbinnedOverrides++;
		} else {
			continue;
		}
		modified++;
		sum += effectiveMultiplierFor(neuron, bins, intensity);
	}
	return {
		classified,
		modified,
		byBin,
		unbinnedOverrides,
		meanEffect: modified ? sum / modified : 1
	};
}

export function recipeSummary(recipe: Recipe): RecipeSummary {
	const density = recipeDensity(recipe.neurons, recipe.bins, recipe.intensity);
	return {
		id: recipe.id,
		name: recipe.name,
		description: recipe.description,
		createdAt: recipe.createdAt,
		updatedAt: recipe.updatedAt,
		classified: density.classified,
		malice: density.byBin.malice,
		bins: { ...recipe.bins },
		intensity: recipe.intensity,
		binCounts: {
			dread: density.byBin.dread,
			woe: density.byBin.woe,
			malice: density.byBin.malice,
			frolic: density.byBin.frolic
		},
		unbinned: TOTAL_NEURONS - density.classified,
		effect: density.meanEffect,
		modelId: recipe.model.id,
		modelQuant: recipe.model.quant,
		modelRevision: recipe.model.revision
	};
}

export function normalizeRecipe(raw: unknown): Recipe {
	if (!raw || typeof raw !== 'object') throw new Error('Recipe payload is not an object.');
	const value = raw as Partial<Recipe> & { neurons?: unknown };

	if (value.schema !== RECIPE_SCHEMA) {
		throw new Error(`Unsupported recipe schema: ${String(value.schema ?? 'missing')}.`);
	}
	if (!value.model || typeof value.model !== 'object') throw new Error('Recipe is missing model metadata.');

	const rawBins = value.bins && typeof value.bins === 'object' ? value.bins : {};
	const bins: RecipeBins = {
		dread: clampMultiplier(
			Number((rawBins as Record<string, unknown>).dread ?? BASE_BIN_MULTIPLIERS.dread)
		),
		woe: clampMultiplier(Number((rawBins as Record<string, unknown>).woe ?? BASE_BIN_MULTIPLIERS.woe)),
		frolic: clampMultiplier(
			Number((rawBins as Record<string, unknown>).frolic ?? BASE_BIN_MULTIPLIERS.frolic)
		)
	};
	const intensity = Math.min(
		GLOBAL_INFLUENCE_MAX,
		Math.max(0, Number.isFinite(Number(value.intensity)) ? Number(value.intensity) : GLOBAL_INFLUENCE_DEFAULT)
	);

	if (!Array.isArray(value.neurons)) throw new Error('Recipe neurons must be an array.');
	const seen = new Set<number>();
	const neurons: RecipeNeuron[] = [];
	for (const item of value.neurons) {
		if (!item || typeof item !== 'object') continue;
		const i = Number((item as RecipeNeuron).i);
		const b = Number((item as RecipeNeuron).b);
		if (!Number.isInteger(i) || i < 0 || i >= TOTAL_NEURONS) continue;
		if (![0, 1, 2, 3, 4].includes(b) || seen.has(i)) continue;
		const neuron: RecipeNeuron = { i, b: b as BinIndex };
		const rawMultiplier = (item as RecipeNeuron).m;
		const hasMultiplier = typeof rawMultiplier === 'number' && Number.isFinite(rawMultiplier);
		if (hasMultiplier) neuron.m = clampMultiplier(rawMultiplier);
		// Acceptable is unbinned. Keep the address only when it carries a real
		// per-neuron override; a bare "acceptable" filing is simply unbinned.
		if (neuron.b === BIN_INDEX.unbinned && !hasMultiplier) continue;
		if (neuron.b === BIN_INDEX.malice) delete neuron.m;
		seen.add(i);
		neurons.push(neuron);
	}
	neurons.sort((a, b) => a.i - b.i);

	const now = new Date().toISOString();
	const model = value.model as Partial<RecipeModelRef>;
	return {
		schema: RECIPE_SCHEMA,
		id: typeof value.id === 'string' && value.id ? value.id : cryptoId(),
		name: typeof value.name === 'string' ? value.name.slice(0, 72) : '',
		description: typeof value.description === 'string' ? value.description.slice(0, 512) : '',
		createdAt: typeof value.createdAt === 'string' ? value.createdAt : now,
		updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : now,
		model: {
			id: typeof model.id === 'string' ? model.id : MODEL_SPEC.id,
			quant: typeof model.quant === 'string' ? model.quant : MODEL_SPEC.quant,
			revision: typeof model.revision === 'string' ? model.revision : MODEL_SPEC.revision,
			sha256: typeof model.sha256 === 'string' ? model.sha256 : MODEL_SPEC.sha256,
			layers: Number(model.layers) || MODEL_SPEC.layers,
			neuronsPerLayer: Number(model.neuronsPerLayer) || NEURONS_PER_LAYER
		},
		bins,
		intensity,
		neurons
	};
}

export function binName(index: BinIndex): 'unbinned' | BinId {
	return (['unbinned', 'dread', 'woe', 'malice', 'frolic'] as const)[index];
}
