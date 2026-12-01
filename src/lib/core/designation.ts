const ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function fnv1a(input: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash >>> 0;
}

function encode32(value: number, length = 4): string {
	let out = '';
	let v = value >>> 0;
	for (let i = 0; i < length; i++) {
		out = ALPHABET[v % ALPHABET.length] + out;
		v = Math.floor(v / ALPHABET.length);
	}
	return out;
}

/** Stable visual designation for the active working recipe. */
export function recipeDesignation(input: {
	name: string;
	filed: number;
	dread: number;
	woe: number;
	malice: number;
	frolic: number;
	bins: { dread: number; woe: number; frolic: number };
	intensity: number;
	overrides?: number;
}): string {
	const signature = [
		input.name,
		input.filed,
		input.dread,
		input.woe,
		input.malice,
		input.frolic,
		input.bins.dread.toFixed(2),
		input.bins.woe.toFixed(2),
		input.bins.frolic.toFixed(2),
		input.intensity.toFixed(2),
		input.overrides ?? 0
	].join('\u0000');
	const hash = fnv1a(signature);
	return `R-${encode32(hash & 0xffff, 4)}-${encode32((hash >>> 8) & 0xffff, 4)}`;
}
