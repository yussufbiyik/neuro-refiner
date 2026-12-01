import {
	BASE_BIN_MULTIPLIERS,
	BIN_INDEX,
	GLOBAL_INFLUENCE_DEFAULT,
	GLOBAL_INFLUENCE_MAX,
	LAYERS,
	TOTAL_NEURONS,
	clampMultiplier,
	effectiveBinMultipliers,
	neuronIndex,
	neuronLayer,
	type BinId,
	type BinIndex
} from '#lib/core/constants';
import {
	RECIPE_SCHEMA,
	createEmptyRecipe,
	currentRecipeModel,
	normalizeRecipe,
	recipeDensity,
	recipeSummary,
	type Recipe,
	type RecipeBins,
	type RecipeModelRef,
	type RecipeNeuron,
	type RecipeSummary
} from '#lib/recipes/schema';
import {
	deleteRecipe,
	listRecipes,
	loadActiveRecipe,
	saveActiveRecipe,
	saveRecipe
} from '#lib/recipes/storage';

type InternalState = 0 | 1 | 2 | 3 | 4; // unbinned, dread, woe, malice, frolic

export interface FieldCounts {
	dread: number;
	woe: number;
	malice: number;
	frolic: number;
	unbinned: number;
	filed: number;
	modified: number;
	overrides: number;
	meanEffect: number;
}

export interface SelectionBinMix {
	dread: number;
	woe: number;
	malice: number;
	frolic: number;
	unbinned: number;
}

export interface AddressRange {
	start: number;
	end: number;
	layerStart: number;
	layerEnd: number;
	count: number;
	label: string;
}

const EMPTY_COUNTS: FieldCounts = {
	dread: 0,
	woe: 0,
	malice: 0,
	frolic: 0,
	unbinned: TOTAL_NEURONS,
	filed: 0,
	modified: 0,
	overrides: 0,
	meanEffect: 1
};

export class RecipeStore {
	/* Reactive identity + controls */
	name = $state('');
	description = $state('');
	id = $state('');
	createdAt = $state('');
	updatedAt = $state('');
	model = $state<RecipeModelRef>(currentRecipeModel());
	bins = $state<RecipeBins>({
		dread: BASE_BIN_MULTIPLIERS.dread,
		woe: BASE_BIN_MULTIPLIERS.woe,
		frolic: BASE_BIN_MULTIPLIERS.frolic
	});
	intensity = $state<number>(GLOBAL_INFLUENCE_DEFAULT);
	counts = $state<FieldCounts>({ ...EMPTY_COUNTS });
	layerCounts = $state<number[]>(new Array(LAYERS).fill(0));
	saved = $state<RecipeSummary[]>([]);
	hydrated = $state(false);
	lastAutosaveAt = $state<string | null>(null);
	revision = $state(0);

	/* Non-reactive hot-path storage */
	private states = new Uint8Array(TOTAL_NEURONS);
	private overrideFlags = new Uint8Array(TOTAL_NEURONS);
	private overrideValues = new Float32Array(TOTAL_NEURONS).fill(1);
	private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
	private autosaveQueued = false;

	async hydrate(): Promise<void> {
		if (this.hydrated) return;
		try {
			const active = await loadActiveRecipe();
			if (active) this.importRecipe(active, false);
			else this.resetToEmpty('', false);
		} catch {
			this.resetToEmpty('', false);
		}
		this.hydrated = true;
		this.recount();
		if (this.autosaveQueued) {
			this.autosaveQueued = false;
			this.scheduleAutosave();
		}
		await this.refreshSaved();
	}

	async refreshSaved(): Promise<void> {
		try {
			const recipes = await listRecipes();
			this.saved = recipes
				.map((recipe) => recipeSummary(recipe))
				.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		} catch {
			this.saved = [];
		}
	}

	resetToEmpty(name = '', autosave = true) {
		const recipe = createEmptyRecipe(name);
		this.applyRecipeData(recipe);
		if (autosave) this.scheduleAutosave();
	}

	private applyRecipeData(recipe: Recipe) {
		this.name = recipe.name;
		this.description = recipe.description;
		this.id = recipe.id;
		this.createdAt = recipe.createdAt;
		this.updatedAt = recipe.updatedAt;
		this.model = recipe.model;
		this.bins = {
			dread: recipe.bins.dread,
			woe: recipe.bins.woe,
			frolic: recipe.bins.frolic
		};
		this.intensity = recipe.intensity;
		this.states.fill(0);
		this.overrideFlags.fill(0);
		this.overrideValues.fill(1);
		for (const neuron of recipe.neurons) {
			const state: InternalState =
				neuron.b === BIN_INDEX.dread
					? 1
					: neuron.b === BIN_INDEX.woe
						? 2
						: neuron.b === BIN_INDEX.malice
							? 3
							: neuron.b === BIN_INDEX.frolic
								? 4
								: 0;
			this.states[neuron.i] = state;
			if (typeof neuron.m === 'number' && state !== 3) {
				this.overrideFlags[neuron.i] = 1;
				this.overrideValues[neuron.i] = clampMultiplier(neuron.m);
			}
		}
		this.recount();
	}

	importRecipe(raw: unknown, autosave = true): Recipe {
		const recipe = normalizeRecipe(raw);
		this.applyRecipeData(recipe);
		if (autosave) this.scheduleAutosave();
		return recipe;
	}

	/* ---------------- hot-path field state ---------------- */

	get effectiveBins(): Record<BinId, number> {
		void this.revision;
		return effectiveBinMultipliers(this.bins, this.intensity);
	}

	stateAt(index: number): InternalState {
		void this.revision;
		return this.states[index] as InternalState;
	}

	binAt(index: number): BinId | null {
		const state = this.stateAt(index);
		if (state === 1) return 'dread';
		if (state === 2) return 'woe';
		if (state === 3) return 'malice';
		if (state === 4) return 'frolic';
		return null;
	}

	hasOverride(index: number): boolean {
		void this.revision;
		return this.overrideFlags[index] === 1 && this.states[index] !== 3;
	}

	overrideAt(index: number): number {
		void this.revision;
		return this.overrideValues[index];
	}

	effectiveAt(index: number): number {
		const state = this.stateAt(index);
		if (state === 3) return 0;
		if (this.overrideFlags[index]) return this.overrideValues[index];
		if (state === 1) return this.effectiveBins.dread;
		if (state === 2) return this.effectiveBins.woe;
		if (state === 4) return this.effectiveBins.frolic;
		return 1;
	}

	/* ---------------- mutations ---------------- */

	assign(indices: Iterable<number>, bin: BinId) {
		const state: InternalState =
			bin === 'dread' ? 1 : bin === 'woe' ? 2 : bin === 'malice' ? 3 : 4;
		for (const index of indices) {
			if (index < 0 || index >= TOTAL_NEURONS) continue;
			this.states[index] = state;
			this.overrideFlags[index] = 0;
			this.overrideValues[index] = 1;
		}
		this.touch();
	}

	unassign(indices: Iterable<number>) {
		for (const index of indices) {
			if (index < 0 || index >= TOTAL_NEURONS) continue;
			this.states[index] = 0;
			this.overrideFlags[index] = 0;
			this.overrideValues[index] = 1;
		}
		this.touch();
	}

	clearOverrides(indices: Iterable<number>) {
		for (const index of indices) {
			if (index < 0 || index >= TOTAL_NEURONS) continue;
			this.overrideFlags[index] = 0;
			this.overrideValues[index] = 1;
		}
		this.touch();
	}

	setOverride(indices: Iterable<number>, multiplier: number) {
		const value = clampMultiplier(multiplier);
		for (const index of indices) {
			if (index < 0 || index >= TOTAL_NEURONS) continue;
			if (this.states[index] === 3) continue;
			this.overrideFlags[index] = 1;
			this.overrideValues[index] = value;
		}
		this.touch();
	}

	setIntensity(value: number) {
		this.intensity = Math.min(
			GLOBAL_INFLUENCE_MAX,
			Math.max(0, Math.round(value * 100) / 100)
		);
		this.touch();
	}

	private touch() {
		this.updatedAt = new Date().toISOString();
		this.recount();
		this.scheduleAutosave();
	}

	recount() {
		let dread = 0;
		let woe = 0;
		let malice = 0;
		let frolic = 0;
		let filed = 0;
		let modified = 0;
		let overrides = 0;
		let effectSum = 0;
		const layerFiled = new Array<number>(LAYERS).fill(0);
		const effective = this.effectiveBins;

		for (let i = 0; i < TOTAL_NEURONS; i++) {
			const state = this.states[i];
			const hasOverride = this.overrideFlags[i] === 1 && state !== 3;
			if (state === 0 && !hasOverride) continue;
			if (hasOverride) overrides++;
			if (state !== 0) {
				filed++;
				layerFiled[neuronLayer(i)]++;
				if (state === 1) dread++;
				else if (state === 2) woe++;
				else if (state === 3) malice++;
				else if (state === 4) frolic++;
			}
			modified++;
			let effect: number;
			if (state === 3) effect = 0;
			else if (hasOverride) effect = this.overrideValues[i];
			else if (state === 1) effect = effective.dread;
			else if (state === 2) effect = effective.woe;
			else if (state === 4) effect = effective.frolic;
			else effect = 1;
			effectSum += effect;
		}

		this.layerCounts = layerFiled;
		this.counts = {
			dread,
			woe,
			malice,
			frolic,
			unbinned: TOTAL_NEURONS - filed,
			filed,
			modified,
			overrides,
			meanEffect: modified ? effectSum / modified : 1
		};
		this.revision++;
	}

	/* ---------------- selection helpers ---------------- */

	mixFor(indices: Iterable<number>): SelectionBinMix {
		const mix: SelectionBinMix = { dread: 0, woe: 0, malice: 0, frolic: 0, unbinned: 0 };
		for (const index of indices) {
			const state = this.states[index];
			if (state === 1) mix.dread++;
			else if (state === 2) mix.woe++;
			else if (state === 3) mix.malice++;
			else if (state === 4) mix.frolic++;
			else mix.unbinned++;
		}
		return mix;
	}

	selectionEffect(indices: Iterable<number>): { mean: number; min: number; max: number; overrides: number } {
		let count = 0;
		let sum = 0;
		let min = 1;
		let max = 0;
		let overrides = 0;
		for (const index of indices) {
			const value = this.effectiveAt(index);
			sum += value;
			min = Math.min(min, value);
			max = Math.max(max, value);
			count++;
			if (this.overrideFlags[index] && this.states[index] !== 3) overrides++;
		}
		return { mean: count ? sum / count : 1, min: count ? min : 0, max: count ? max : 0, overrides };
	}

	addressRanges(indices: number[]): AddressRange[] {
		const sorted = [...indices].sort((a, b) => a - b);
		const ranges: AddressRange[] = [];
		let start = -1;
		let previous = -2;
		const flush = () => {
			if (start < 0) return;
			const end = previous;
			const layerStart = neuronLayer(start);
			const layerEnd = neuronLayer(end);
			ranges.push({
				start,
				end,
				layerStart,
				layerEnd,
				count: end - start + 1,
				label:
					layerStart === layerEnd
						? `L${String(layerStart).padStart(2, '0')} N${String(neuronIndex(start)).padStart(4, '0')}–${String(neuronIndex(end)).padStart(4, '0')}`
						: `L${String(layerStart).padStart(2, '0')}–L${String(layerEnd).padStart(2, '0')}`
			});
		};
		for (const index of sorted) {
			if (index === previous + 1) {
				previous = index;
				continue;
			}
			flush();
			start = index;
			previous = index;
		}
		flush();
		return ranges;
	}

	buildScales(): Float32Array {
		const scales = new Float32Array(TOTAL_NEURONS).fill(1);
		const effective = effectiveBinMultipliers(this.bins, this.intensity);
		for (let i = 0; i < TOTAL_NEURONS; i++) {
			const state = this.states[i];
			if (state === 0) {
				if (this.overrideFlags[i]) scales[i] = this.overrideValues[i];
				continue;
			}
			if (state === 3) scales[i] = 0;
			else if (this.overrideFlags[i]) scales[i] = this.overrideValues[i];
			else if (state === 1) scales[i] = effective.dread;
			else if (state === 2) scales[i] = effective.woe;
			else if (state === 4) scales[i] = effective.frolic;
		}
		return scales;
	}

	/** Compact recipe sent to the codec and local archive. */
	toRecipe(): Recipe {
		const neurons: RecipeNeuron[] = [];
		for (let i = 0; i < TOTAL_NEURONS; i++) {
			const state = this.states[i];
			const hasOverride = this.overrideFlags[i] === 1 && state !== 3;
			if (state === 0 && !hasOverride) continue;
			let b: BinIndex;
			if (state === 1) b = BIN_INDEX.dread;
			else if (state === 2) b = BIN_INDEX.woe;
			else if (state === 3) b = BIN_INDEX.malice;
			else if (state === 4) b = BIN_INDEX.frolic;
			else b = BIN_INDEX.unbinned;
			const neuron: RecipeNeuron = { i, b };
			if (hasOverride) neuron.m = clampMultiplier(this.overrideValues[i]);
			neurons.push(neuron);
		}
		return {
			schema: RECIPE_SCHEMA,
			id: this.id,
			name: this.name,
			description: this.description,
			createdAt: this.createdAt || new Date().toISOString(),
			updatedAt: this.updatedAt || new Date().toISOString(),
			model: {
				id: this.model.id,
				quant: this.model.quant,
				revision: this.model.revision,
				sha256: this.model.sha256,
				layers: this.model.layers,
				neuronsPerLayer: this.model.neuronsPerLayer
			},
			bins: {
				dread: this.bins.dread,
				woe: this.bins.woe,
				frolic: this.bins.frolic
			},
			intensity: this.intensity,
			neurons
		};
	}

	get isEmpty(): boolean {
		void this.revision;
		return this.counts.modified === 0;
	}

	get fieldEffect(): number {
		void this.revision;
		return this.counts.meanEffect;
	}

	get totalFiled(): number {
		void this.revision;
		return this.counts.filed;
	}

	/* ---------------- persistence ---------------- */

	scheduleAutosave() {
		if (!this.hydrated) {
			this.autosaveQueued = true;
			return;
		}
		if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
		this.autosaveTimer = setTimeout(async () => {
			this.autosaveTimer = null;
			await this.persistActive();
		}, 650);
	}

	private async persistActive() {
		try {
			await saveActiveRecipe(this.toRecipe());
			this.lastAutosaveAt = new Date().toISOString();
		} catch {
			/* Local storage may be unavailable; the UI keeps working. */
		}
	}

	/** Flush a pending autosave (used on page hide/reload). */
	flushAutosave() {
		if (!this.hydrated) return;
		if (this.autosaveTimer) {
			clearTimeout(this.autosaveTimer);
			this.autosaveTimer = null;
		}
		void this.persistActive();
	}

	async saveNamed(): Promise<boolean> {
		if (!this.name.trim()) return false;
		const recipe = this.toRecipe();
		recipe.updatedAt = new Date().toISOString();
		recipe.name = this.name.trim().slice(0, 72);
		this.updatedAt = recipe.updatedAt;
		try {
			await saveRecipe(recipe);
			await this.refreshSaved();
			return true;
		} catch {
			return false;
		}
	}

	async deleteSaved(id: string): Promise<boolean> {
		try {
			await deleteRecipe(id);
			await this.refreshSaved();
			return true;
		} catch {
			return false;
		}
	}

	async loadSaved(id: string): Promise<Recipe | null> {
		try {
			const recipes = await listRecipes();
			const recipe = recipes.find((entry) => entry.id === id) ?? null;
			if (recipe) {
				this.applyRecipeData(recipe);
				this.scheduleAutosave();
			}
			return recipe;
		} catch {
			return null;
		}
	}

	density() {
		return recipeDensity(this.toRecipe().neurons, this.bins, this.intensity);
	}

	/** Utility used by the benchmark panel. */
	summary(): RecipeSummary {
		return recipeSummary(this.toRecipe());
	}
}

export const recipe = new RecipeStore();
