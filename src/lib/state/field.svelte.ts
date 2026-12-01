import { LAYERS, NEURONS_PER_LAYER, TOTAL_NEURONS } from '#lib/core/constants';

export const FIELD_PROBE = 'The field is';

function fallbackReading(globalIndex: number): number {
	let x = (globalIndex + 0x9e3779b9) >>> 0;
	x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
	x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
	x = (x ^ (x >>> 16)) >>> 0;
	return Math.round((0.05 + (x % 9950) / 1000) * 1000) / 1000;
}

/**
 * Decimal field readings. Once a model is mounted, these are normalized
 * activation magnitudes captured from the fixed probe prompt. Before that (or
 * if the model is unavailable), they are deterministic registry fallbacks,
 * clearly labelled as uncalibrated in the interface.
 */
class NeuronFieldStore {
	version = $state(0);
	calibrated = $state(false);
	calibrating = $state(false);
	probe = $state(FIELD_PROBE);
	private values = new Float32Array(TOTAL_NEURONS);

	constructor() {
		this.fillFallback();
	}

	valueAt(globalIndex: number): number {
		void this.version;
		return this.values[globalIndex] ?? 0.001;
	}

	private fillFallback() {
		for (let i = 0; i < TOTAL_NEURONS; i++) this.values[i] = fallbackReading(i);
	}

	setCalibrating(value: boolean) {
		this.calibrating = value;
	}

	applyRawCalibration(raw: Float32Array, probe = FIELD_PROBE) {
		if (raw.length !== TOTAL_NEURONS) throw new Error('Calibration returned the wrong field size.');
		// Normalize per layer as a percentile reading of the probe activation
		// magnitude. This avoids a handful of outliers collapsing the field while
		// still deriving every decimal from real model activations.
		for (let layer = 0; layer < LAYERS; layer++) {
			const base = layer * NEURONS_PER_LAYER;
			const order = Array.from({ length: NEURONS_PER_LAYER }, (_, index) => index);
			order.sort((a, b) => {
				const av = Number.isFinite(raw[base + a]) ? Math.abs(raw[base + a]) : 0;
				const bv = Number.isFinite(raw[base + b]) ? Math.abs(raw[base + b]) : 0;
				return av === bv ? a - b : av - bv;
			});
			for (let rank = 0; rank < NEURONS_PER_LAYER; rank++) {
				const index = order[rank];
				const position = NEURONS_PER_LAYER > 1 ? rank / (NEURONS_PER_LAYER - 1) : 0;
				this.values[base + index] = Math.round((0.001 + position * 9.997) * 1000) / 1000;
			}
		}
		this.probe = probe;
		this.calibrated = true;
		this.version++;
	}

	resetCalibration() {
		this.fillFallback();
		this.calibrated = false;
		this.calibrating = false;
		this.version++;
	}
}

export const field = new NeuronFieldStore();
