import { MODEL_KEY, TOTAL_NEURONS } from '#lib/core/constants';
import { VIBE_PROMPT_SET_VERSION } from './prompts';

export const VIBE_PROFILE_VERSION = 2;

export interface NeuronVibeProfile {
	key: string;
	modelKey: string;
	algorithm: number;
	promptSet: number;
	promptCount: number;
	behaviorPrompts: number;
	createdAt: string;
	/** Values below are quantized 0..255, ordered by global neuron address. */
	frequency: Uint8Array;
	magnitude: Uint8Array;
	variance: Uint8Array;
	contribution: Uint8Array;
	specificity: Uint8Array;
	consistency: Uint8Array;
}

export interface NeuronVibeVisual {
	size: number;
	weight: number;
	brightness: number;
	glow: number;
}

export function vibeProfileKey() {
	return `${MODEL_KEY}|${TOTAL_NEURONS}|v${VIBE_PROFILE_VERSION}|p${VIBE_PROMPT_SET_VERSION}`;
}

export function isValidVibeProfile(value: unknown): value is NeuronVibeProfile {
	if (!value || typeof value !== 'object') return false;
	const profile = value as NeuronVibeProfile;
	if (profile.key !== vibeProfileKey()) return false;
	if (profile.algorithm !== VIBE_PROFILE_VERSION) return false;
	if (profile.promptSet !== VIBE_PROMPT_SET_VERSION) return false;
	const fields: (keyof NeuronVibeProfile)[] = [
		'frequency',
		'magnitude',
		'variance',
		'contribution',
		'specificity',
		'consistency'
	];
	for (const field of fields) {
		const array = profile[field];
		if (!(array instanceof Uint8Array) || array.length !== TOTAL_NEURONS) return false;
	}
	return true;
}
