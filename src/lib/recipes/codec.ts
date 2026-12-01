import {
	RECIPE_FILE_FORMAT,
	RECIPE_SCHEMA,
	currentRecipeModel,
	type Recipe,
	type RecipeFile,
	type RecipeModelRef,
	type RecipeNeuron
} from './schema';
import { BIN_INDEX, GLOBAL_INFLUENCE_MAX, MAX_NEURON_MULTIPLIER, TOTAL_NEURONS, type BinIndex } from '#lib/core/constants';

const CODE_PREFIX = 'NR2.';
const RAW_PREFIX = 'NR2U.';
const MAGIC = [0x4e, 0x52]; // NR
const VERSION = 2;
const MAX_ENTRIES = TOTAL_NEURONS;
const MAX_NAME = 72;
const MAX_DESCRIPTION = 512;

class ByteWriter {
	private bytes: number[] = [];
	u8(value: number) {
		this.bytes.push(value & 0xff);
	}
	u16(value: number) {
		this.bytes.push(value & 0xff, (value >>> 8) & 0xff);
	}
	u32(value: number) {
		this.bytes.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
	}
	varint(value: number) {
		if (!Number.isInteger(value) || value < 0) throw new Error('Varint requires a non-negative integer.');
		let v = value;
		while (v >= 0x80) {
			this.bytes.push((v & 0x7f) | 0x80);
			v >>>= 7;
		}
		this.bytes.push(v & 0x7f);
	}
	utf8(value: string) {
		const bytes = new TextEncoder().encode(value);
		this.bytes.push(...bytes);
	}
	raw(bytes: Uint8Array) {
		for (const b of bytes) this.bytes.push(b);
	}
	out(): Uint8Array {
		return new Uint8Array(this.bytes);
	}
}

class ByteReader {
	private offset = 0;
	private readonly view: DataView;
	constructor(private readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	get remaining() {
		return this.bytes.byteLength - this.offset;
	}
	u8() {
		if (this.offset + 1 > this.bytes.byteLength) throw new Error('Recipe payload ended unexpectedly.');
		return this.bytes[this.offset++];
	}
	u16() {
		if (this.offset + 2 > this.bytes.byteLength) throw new Error('Recipe payload ended unexpectedly.');
		const v = this.view.getUint16(this.offset, true);
		this.offset += 2;
		return v;
	}
	u32() {
		if (this.offset + 4 > this.bytes.byteLength) throw new Error('Recipe payload ended unexpectedly.');
		const v = this.view.getUint32(this.offset, true);
		this.offset += 4;
		return v;
	}
	varint(): number {
		let value = 0;
		let shift = 0;
		for (;;) {
			if (this.offset >= this.bytes.byteLength) throw new Error('Recipe varint ended unexpectedly.');
			const byte = this.bytes[this.offset++];
			value += (byte & 0x7f) * Math.pow(2, shift);
			if ((byte & 0x80) === 0) return value;
			shift += 7;
			if (shift > 35) throw new Error('Recipe varint is malformed.');
		}
	}
	utf8(length: number): string {
		if (this.offset + length > this.bytes.byteLength) throw new Error('Recipe string ended unexpectedly.');
		const text = new TextDecoder().decode(this.bytes.subarray(this.offset, this.offset + length));
		this.offset += length;
		return text;
	}
	raw(length: number): Uint8Array {
		if (this.offset + length > this.bytes.byteLength) throw new Error('Recipe payload ended unexpectedly.');
		const value = this.bytes.subarray(this.offset, this.offset + length);
		this.offset += length;
		return value;
	}
	skip(length: number) {
		if (this.offset + length > this.bytes.byteLength) throw new Error('Recipe payload ended unexpectedly.');
		this.offset += length;
	}
}

function fnv1a32(bytes: Uint8Array): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < bytes.length; i++) {
		hash ^= bytes[i];
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash >>> 0;
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array {
	const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
	const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
	if (typeof CompressionStream === 'undefined') throw new Error('compress-unsupported');
	const copy = bytes.slice().buffer as ArrayBuffer;
	const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('deflate-raw'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
	if (typeof DecompressionStream === 'undefined') throw new Error('Decompression is unavailable in this browser.');
	const copy = bytes.slice().buffer as ArrayBuffer;
	const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

function encodeModelRef(writer: ByteWriter, model: RecipeModelRef) {
	const known = currentRecipeModel();
	const matchesKnown =
		model.id === known.id &&
		model.quant === known.quant &&
		model.revision === known.revision &&
		model.sha256 === known.sha256 &&
		model.layers === known.layers &&
		model.neuronsPerLayer === known.neuronsPerLayer;
	if (matchesKnown) {
		// Registry shorthand: the app's pinned model is identified by one flag
		// byte, so shared recipes stay compact while still binding to the exact
		// artifact through MODEL_SPEC.
		writer.u8(1);
		return;
	}
	writer.u8(0);
	const serialized = [
		model.id,
		model.quant,
		model.revision,
		model.sha256,
		String(model.layers),
		String(model.neuronsPerLayer)
	].join('\u0000');
	const bytes = new TextEncoder().encode(serialized);
	writer.varint(bytes.length);
	writer.raw(bytes);
}

function decodeModelRef(reader: ByteReader): RecipeModelRef {
	const flag = reader.u8();
	if (flag === 1) return currentRecipeModel();
	if (flag !== 0) throw new Error('Recipe model reference is malformed.');
	const length = reader.varint();
	if (length > 1024) throw new Error('Recipe model metadata is malformed.');
	const parts = reader.utf8(length).split('\u0000');
	if (parts.length !== 6) throw new Error('Recipe model metadata is incomplete.');
	return {
		id: parts[0],
		quant: parts[1],
		revision: parts[2],
		sha256: parts[3],
		layers: Number(parts[4]) || 32,
		neuronsPerLayer: Number(parts[5]) || 2560
	};
}

function encodedNeurons(neurons: RecipeNeuron[]): RecipeNeuron[] {
	const sorted = [...neurons]
		.filter((n) => Number.isInteger(n.i) && n.i >= 0 && n.i < TOTAL_NEURONS)
		.sort((a, b) => a.i - b.i);
	const deduped: RecipeNeuron[] = [];
	let last = -1;
	for (const n of sorted) {
		if (n.i === last) continue;
		if (n.b < 0 || n.b > 4) continue;
		if (n.b === BIN_INDEX.unbinned && typeof n.m !== 'number') continue;
		last = n.i;
		deduped.push(n);
	}
	return deduped;
}

function recipePayload(recipe: Recipe): Uint8Array {
	const writer = new ByteWriter();
	writer.u8(MAGIC[0]);
	writer.u8(MAGIC[1]);
	writer.u8(VERSION);
	const name = recipe.name.slice(0, MAX_NAME);
	const description = recipe.description.slice(0, MAX_DESCRIPTION);
	let flags = 0;
	if (name) flags |= 1;
	if (description) flags |= 2;
	writer.u8(flags);
	encodeModelRef(writer, recipe.model);
	writer.u8(Math.round(recipe.bins.dread * 255));
	writer.u8(Math.round(recipe.bins.woe * 255));
	writer.u8(Math.round((recipe.bins.frolic / MAX_NEURON_MULTIPLIER) * 255));
	writer.u8(Math.round((recipe.intensity / GLOBAL_INFLUENCE_MAX) * 255));

	const neurons = encodedNeurons(recipe.neurons);
	writer.varint(neurons.length);
	let previous = 0;
	for (const neuron of neurons) {
		writer.varint(neuron.i - previous);
		previous = neuron.i;
		const hasOverride = typeof neuron.m === 'number' && neuron.b !== BIN_INDEX.malice;
		writer.u8((neuron.b & 0x07) | (hasOverride ? 0x08 : 0));
		if (hasOverride) {
			writer.u8(
				Math.round(
					(Math.min(MAX_NEURON_MULTIPLIER, Math.max(0, neuron.m!)) / MAX_NEURON_MULTIPLIER) * 255
				)
			);
		}
	}
	if (name) {
		const bytes = new TextEncoder().encode(name);
		writer.varint(bytes.length);
		writer.raw(bytes);
	}
	if (description) {
		const bytes = new TextEncoder().encode(description);
		writer.varint(bytes.length);
		writer.raw(bytes);
	}
	const body = writer.out();
	const checksum = fnv1a32(body);
	const result = new Uint8Array(body.length + 4);
	result.set(body);
	new DataView(result.buffer).setUint32(body.length, checksum, true);
	return result;
}

export interface EncodedRecipe {
	code: string;
	hash: string;
	byteSize: number;
	compressed: boolean;
}

export async function encodeRecipe(recipe: Recipe): Promise<EncodedRecipe> {
	const payload = recipePayload(recipe);
	const hash = await shortHash(payload);
	let code: string;
	let compressed = true;
	try {
		const deflated = await deflateRaw(payload);
		code = CODE_PREFIX + toBase64Url(deflated);
	} catch {
		compressed = false;
		code = RAW_PREFIX + toBase64Url(payload);
	}
	return { code, hash, byteSize: payload.byteLength, compressed };
}

export interface DecodedRecipe {
	recipe: Recipe;
	hash: string;
	modelMismatch: boolean;
}

export async function decodeRecipe(input: string, expectedModelKey?: string): Promise<DecodedRecipe> {
	let code = input.trim();
	if (!code) throw new Error('No recipe code was provided.');
	// Accept a full URL with a fragment.
	const fragmentIndex = code.indexOf('#');
	if (fragmentIndex >= 0) code = code.slice(fragmentIndex + 1);
	if (code.startsWith('nr=')) code = code.slice(3);
	if (code.startsWith('gnr=')) code = code.slice(4);
	if (code.startsWith('#')) code = code.slice(1);
	try {
		code = decodeURIComponent(code);
	} catch {
		// Codes generated by this app are already URL-safe.
	}
	const compressed = code.startsWith(CODE_PREFIX);
	const raw = code.startsWith(RAW_PREFIX);
	if (!compressed && !raw) throw new Error('Unrecognised recipe code prefix.');
	const encoded = code.slice(compressed ? CODE_PREFIX.length : RAW_PREFIX.length);
	if (!encoded) throw new Error('Recipe code is empty.');
	let payload: Uint8Array;
	try {
		const bytes = fromBase64Url(encoded);
		payload = compressed ? await inflateRaw(bytes) : bytes;
	} catch {
		throw new Error('Recipe code could not be decoded. It may be truncated or corrupt.');
	}
	if (payload.byteLength < 12) throw new Error('Recipe payload is too short.');
	const checksum = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(
		payload.byteLength - 4,
		true
	);
	const body = payload.subarray(0, payload.byteLength - 4);
	if (fnv1a32(body) !== checksum) throw new Error('Recipe checksum mismatch. The code is corrupt.');

	const reader = new ByteReader(body);
	if (reader.u8() !== MAGIC[0] || reader.u8() !== MAGIC[1]) throw new Error('Recipe magic does not match.');
	const version = reader.u8();
	if (version !== VERSION) throw new Error(`Unsupported recipe code version ${version}.`);
	const flags = reader.u8();
	const model = decodeModelRef(reader);
	const bins = {
		dread: reader.u8() / 255,
		woe: reader.u8() / 255,
		frolic: (reader.u8() / 255) * MAX_NEURON_MULTIPLIER
	};
	const intensity = (reader.u8() / 255) * GLOBAL_INFLUENCE_MAX;
	const count = reader.varint();
	if (count > MAX_ENTRIES) throw new Error('Recipe contains more neurons than the model field.');
	const neurons: RecipeNeuron[] = [];
	let previous = 0;
	for (let i = 0; i < count; i++) {
		previous += reader.varint();
		if (previous < 0 || previous >= TOTAL_NEURONS) throw new Error('Recipe neuron address is out of range.');
		const packed = reader.u8();
		const bin = (packed & 0x07) as BinIndex;
		if (bin > 4) throw new Error('Recipe neuron bin is malformed.');
		const hasOverride = (packed & 0x08) !== 0;
		const neuron: RecipeNeuron = { i: previous, b: bin };
		if (hasOverride) {
			neuron.m = Math.round(((reader.u8() / 255) * MAX_NEURON_MULTIPLIER) * 100) / 100;
		}
		neurons.push(neuron);
	}
	const name = flags & 1 ? reader.utf8(Math.min(MAX_NAME, reader.varint())) : '';
	const description = flags & 2 ? reader.utf8(Math.min(MAX_DESCRIPTION, reader.varint())) : '';
	if (reader.remaining !== 0) throw new Error('Recipe payload has trailing bytes.');

	const now = new Date().toISOString();
	const recipe: Recipe = {
		schema: RECIPE_SCHEMA,
		id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `r-${Date.now().toString(36)}`,
		name,
		description,
		createdAt: now,
		updatedAt: now,
		model,
		bins: {
			dread: Math.min(1, Math.max(0, Math.round(bins.dread * 100) / 100)),
			woe: Math.min(1, Math.max(0, Math.round(bins.woe * 100) / 100)),
			frolic: Math.min(
				MAX_NEURON_MULTIPLIER,
				Math.max(0, Math.round(bins.frolic * 100) / 100)
			)
		},
		intensity: Math.min(2, Math.max(0, Math.round(intensity * 100) / 100)),
		neurons
	};
	const hash = await shortHash(payload);
	return {
		recipe,
		hash,
		modelMismatch: !!expectedModelKey && modelKeyOf(model) !== expectedModelKey
	};
}

function modelKeyOf(model: RecipeModelRef): string {
	return `${model.id}|${model.quant}|${model.revision.slice(0, 12)}`;
}

export async function shortHash(bytes: Uint8Array): Promise<string> {
	if (typeof crypto !== 'undefined' && crypto.subtle) {
		const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
		return [...new Uint8Array(digest)]
			.slice(0, 8)
			.map((b) => b.toString(16).padStart(2, '0'))
			.join('')
			.toUpperCase();
	}
	const a = fnv1a32(bytes).toString(16).padStart(8, '0');
	const b = fnv1a32(bytes.subarray(Math.floor(bytes.length / 2))).toString(16).padStart(8, '0');
	return (a + b).toUpperCase();
}

export function recipeFile(recipe: Recipe, hash: string): RecipeFile {
	return {
		format: RECIPE_FILE_FORMAT,
		version: 2,
		hash,
		recipe
	};
}

export function parseRecipeFile(text: string): { recipe: Recipe; hash?: string } {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new Error('The selected file is not valid JSON.');
	}
	if (!raw || typeof raw !== 'object') throw new Error('The recipe file is empty.');
	const envelope = raw as Partial<RecipeFile> & { recipe?: unknown };
	const recipeRaw = envelope.format === RECIPE_FILE_FORMAT ? envelope.recipe : raw;
	if (!recipeRaw || typeof recipeRaw !== 'object') throw new Error('The recipe file does not contain a recipe.');
	// Reuse the normalizer via a dynamic import boundary would complicate this
	// module; validation happens when the caller imports through the store.
	return {
		recipe: recipeRaw as Recipe,
		hash: typeof envelope.hash === 'string' ? envelope.hash : undefined
	};
}

export function recipeShareUrl(origin: string, pathname: string, code: string): string {
	return `${origin}${pathname}#nr=${code}`;
}

export function codeLengthLabel(length: number): string {
	if (length > 48_000) return 'LARGE';
	if (length > 8_000) return 'LONG';
	return 'COMPACT';
}
