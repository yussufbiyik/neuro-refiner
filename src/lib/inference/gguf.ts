/**
 * Minimal, read-only GGUF v2/v3 parser for the pinned SmolLM2 artifact.
 * Only the metadata and tensor directory are parsed in memory; tensor data is
 * streamed in slices when the GPU buffers are built.
 */

export const GGML_TYPE = {
	F32: 0,
	F16: 1,
	Q4_0: 2,
	Q4_1: 3,
	Q5_0: 6,
	Q5_1: 7,
	Q8_0: 8
} as const;

export const GGML_TYPE_NAME: Record<number, string> = {
	0: 'F32',
	1: 'F16',
	2: 'Q4_0',
	3: 'Q4_1',
	6: 'Q5_0',
	7: 'Q5_1',
	8: 'Q8_0'
};

export interface GgufTensorInfo {
	name: string;
	dims: number[];
	type: number;
	offset: number;
	byteSize: number;
}

export interface GgufHeader {
	version: number;
	tensorCount: number;
	kvCount: number;
	metadata: Record<string, unknown>;
	tensors: GgufTensorInfo[];
	dataStart: number;
	alignment: number;
	headerBytes: number;
}

const GGUF_MAGIC = 0x46554747;
const textDecoder = new TextDecoder();

class Cursor {
	view: DataView;
	offset = 0;

	constructor(readonly bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	ensure(n: number) {
		if (this.offset + n > this.bytes.byteLength) {
			throw new Error('GGUF header exceeds the available read window.');
		}
	}
	u8() {
		this.ensure(1);
		return this.view.getUint8(this.offset++);
	}
	i8() {
		this.ensure(1);
		return this.view.getInt8(this.offset++);
	}
	u16() {
		this.ensure(2);
		const v = this.view.getUint16(this.offset, true);
		this.offset += 2;
		return v;
	}
	i16() {
		this.ensure(2);
		const v = this.view.getInt16(this.offset, true);
		this.offset += 2;
		return v;
	}
	u32() {
		this.ensure(4);
		const v = this.view.getUint32(this.offset, true);
		this.offset += 4;
		return v;
	}
	i32() {
		this.ensure(4);
		const v = this.view.getInt32(this.offset, true);
		this.offset += 4;
		return v;
	}
	f32() {
		this.ensure(4);
		const v = this.view.getFloat32(this.offset, true);
		this.offset += 4;
		return v;
	}
	f64() {
		this.ensure(8);
		const v = this.view.getFloat64(this.offset, true);
		this.offset += 8;
		return v;
	}
	u64(): number {
		this.ensure(8);
		const v = this.view.getBigUint64(this.offset, true);
		this.offset += 8;
		if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('GGUF value exceeds safe integer range.');
		return Number(v);
	}
	i64(): number {
		this.ensure(8);
		const v = this.view.getBigInt64(this.offset, true);
		this.offset += 8;
		if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) {
			throw new Error('GGUF value exceeds safe integer range.');
		}
		return Number(v);
	}
	str(): string {
		const length = this.u64();
		this.ensure(length);
		const value = textDecoder.decode(this.bytes.subarray(this.offset, this.offset + length));
		this.offset += length;
		return value;
	}
	skip(n: number) {
		this.ensure(n);
		this.offset += n;
	}

	value(type: number, depth = 0): unknown {
		if (depth > 4) throw new Error('GGUF metadata is nested too deeply.');
		switch (type) {
			case 0:
				return this.u8();
			case 1:
				return this.i8();
			case 2:
				return this.u16();
			case 3:
				return this.i16();
			case 4:
				return this.u32();
			case 5:
				return this.i32();
			case 6:
				return this.f32();
			case 7:
				return this.u8() !== 0;
			case 8:
				return this.str();
			case 9: {
				const elementType = this.u32();
				const count = this.u64();
				if (count > 5_000_000) throw new Error('GGUF metadata array is unreasonably large.');
				// Large string arrays: still allocate, but avoid intermediate unknown[].
				if (elementType === 8) {
					const values = new Array<string>(count);
					for (let i = 0; i < count; i++) values[i] = this.str();
					return values;
				}
				const values = new Array<unknown>(count);
				for (let i = 0; i < count; i++) values[i] = this.value(elementType, depth + 1);
				return values;
			}
			case 10:
				return this.u64();
			case 11:
				return this.i64();
			case 12:
				return this.f64();
			default:
				throw new Error(`Unsupported GGUF metadata type ${type}.`);
		}
	}
}

export function tensorByteSize(type: number, dims: number[]): number {
	const values = dims.reduce((acc, d) => acc * d, 1);
	switch (type) {
		case GGML_TYPE.F32:
			return values * 4;
		case GGML_TYPE.F16:
			return values * 2;
		case GGML_TYPE.Q4_0:
			return (values / 32) * 18;
		case GGML_TYPE.Q4_1:
			return (values / 32) * 20;
		case GGML_TYPE.Q8_0:
			return (values / 32) * 34;
		default:
			throw new Error(`Unsupported GGML tensor type ${type} (${GGML_TYPE_NAME[type] ?? 'UNKNOWN'}).`);
	}
}

export function parseGgufHeader(bytes: Uint8Array): GgufHeader {
	const cursor = new Cursor(bytes);
	const magic = cursor.u32();
	if (magic !== GGUF_MAGIC) throw new Error('Not a GGUF artifact (magic mismatch).');
	const version = cursor.u32();
	if (version < 2 || version > 3) throw new Error(`Unsupported GGUF version ${version}.`);
	const tensorCount = cursor.u64();
	const kvCount = cursor.u64();
	if (tensorCount > 4096) throw new Error('GGUF tensor count is unreasonable.');
	if (kvCount > 4096) throw new Error('GGUF metadata count is unreasonable.');

	const metadata: Record<string, unknown> = {};
	for (let i = 0; i < kvCount; i++) {
		const key = cursor.str();
		const type = cursor.u32();
		metadata[key] = cursor.value(type);
	}

	const tensors: GgufTensorInfo[] = [];
	for (let i = 0; i < tensorCount; i++) {
		const name = cursor.str();
		const rank = cursor.u32();
		if (rank > 4) throw new Error(`Tensor ${name} has an invalid rank.`);
		const dims: number[] = [];
		for (let d = 0; d < rank; d++) dims.push(cursor.u64());
		const type = cursor.u32();
		const offset = cursor.u64();
		tensors.push({ name, dims, type, offset, byteSize: tensorByteSize(type, dims) });
	}

	const alignment = Number(metadata['general.alignment'] ?? 32) || 32;
	const headerBytes = cursor.offset;
	const dataStart = Math.ceil(headerBytes / alignment) * alignment;
	return {
		version,
		tensorCount,
		kvCount,
		metadata,
		tensors,
		dataStart,
		alignment,
		headerBytes
	};
}

export function numMeta(metadata: Record<string, unknown>, key: string): number {
	const value = metadata[key];
	if (typeof value === 'bigint') return Number(value);
	if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Missing GGUF metadata: ${key}`);
	return value;
}

export function strMeta(metadata: Record<string, unknown>, key: string): string {
	const value = metadata[key];
	if (typeof value !== 'string') throw new Error(`Missing GGUF metadata: ${key}`);
	return value;
}

export function stringArrayMeta(metadata: Record<string, unknown>, key: string): string[] {
	const value = metadata[key];
	if (!Array.isArray(value)) throw new Error(`Missing GGUF string array: ${key}`);
	return value as string[];
}

export interface GgufShape {
	layers: number;
	hidden: number;
	ffn: number;
	heads: number;
	kvHeads: number;
	headDim: number;
	vocab: number;
	context: number;
	ropeTheta: number;
	rmsEpsilon: number;
	arch: string;
}

export function readGgufShape(header: GgufHeader): GgufShape {
	const meta = header.metadata;
	const arch = strMeta(meta, 'general.architecture');
	const layers = numMeta(meta, `${arch}.block_count`);
	const hidden = numMeta(meta, `${arch}.embedding_length`);
	const ffn = numMeta(meta, `${arch}.feed_forward_length`);
	const heads = numMeta(meta, `${arch}.attention.head_count`);
	const kvHeads = numMeta(meta, `${arch}.attention.head_count_kv`);
	const context = numMeta(meta, `${arch}.context_length`);
	const ropeTheta = numMeta(meta, `${arch}.rope.freq_base`);
	const eps = numMeta(meta, `${arch}.attention.layer_norm_rms_epsilon`);
	let vocab = numMeta(meta, `${arch}.vocab_size`);
	if (!vocab) vocab = stringArrayMeta(meta, 'tokenizer.ggml.tokens').length;
	return {
		layers,
		hidden,
		ffn,
		heads,
		kvHeads,
		headDim: hidden / heads,
		vocab,
		context,
		ropeTheta,
		rmsEpsilon: eps,
		arch
	};
}

/** fp16 bit pattern → float32 lookup. Built once; 64K entries. */
let HALF_LUT: Float32Array | null = null;
export function halfToFloat(bits: number): number {
	if (!HALF_LUT) {
		HALF_LUT = new Float32Array(65536);
		const buffer = new ArrayBuffer(4);
		const view = new DataView(buffer);
		for (let i = 0; i < 65536; i++) {
			const sign = (i & 0x8000) ? -1 : 1;
			const exp = (i >> 10) & 0x1f;
			const mant = i & 0x3ff;
			let value: number;
			if (exp === 0) value = sign * Math.pow(2, -14) * (mant / 1024);
			else if (exp === 31) value = mant ? NaN : sign * Infinity;
			else value = sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
			view.setFloat32(0, value, true);
			HALF_LUT[i] = view.getFloat32(0, true);
		}
	}
	return HALF_LUT[bits];
}

export interface RepackedTensor {
	data: Uint8Array;
	/** Repacked block stride in bytes, for the GPU shader. */
	stride: number;
	format: 'f32' | 'q4_0' | 'q4_1' | 'q8_0';
	rows: number;
	cols: number;
}

/**
 * Convert GGUF blocks into a simple, aligned internal layout:
 *   Q4_0  [f32 scale][16 packed nibbles]                 20 bytes / 32 values
 *   Q4_1  [f32 scale][f32 min][16 packed nibbles]        24 bytes / 32 values
 *   Q8_0  [f32 scale][32 int8]                           36 bytes / 32 values
 * The nibble order is preserved from GGML: low nibble = value j,
 * high nibble = value j + 16.
 */
export function repackTensor(tensor: GgufTensorInfo, source: Uint8Array): RepackedTensor {
	const values = tensor.dims.reduce((a, b) => a * b, 1);
	if (tensor.dims.length !== 2) {
		if (tensor.type !== GGML_TYPE.F32) throw new Error(`Vector tensor ${tensor.name} must be F32.`);
		if (values * 4 !== source.byteLength) throw new Error(`Tensor ${tensor.name} has an unexpected byte size.`);
		return {
			data: source,
			stride: 4,
			format: 'f32',
			rows: 1,
			cols: values
		};
	}
	const cols = tensor.dims[0];
	const rows = tensor.dims[1];
	if (cols % 32 !== 0) throw new Error(`Tensor ${tensor.name} width is not a multiple of 32.`);

	const blocks = values / 32;
	const input = new DataView(source.buffer, source.byteOffset, source.byteLength);

	if (tensor.type === GGML_TYPE.Q4_0) {
		if (source.byteLength !== blocks * 18) throw new Error(`Tensor ${tensor.name} has an unexpected Q4_0 size.`);
		const out = new Uint8Array(blocks * 20);
		const outView = new DataView(out.buffer);
		for (let b = 0; b < blocks; b++) {
			const src = b * 18;
			const dst = b * 20;
			outView.setFloat32(dst, halfToFloat(input.getUint16(src, true)), true);
			out.set(source.subarray(src + 2, src + 18), dst + 4);
		}
		return { data: out, stride: 20, format: 'q4_0', rows, cols };
	}

	if (tensor.type === GGML_TYPE.Q4_1) {
		if (source.byteLength !== blocks * 20) throw new Error(`Tensor ${tensor.name} has an unexpected Q4_1 size.`);
		const out = new Uint8Array(blocks * 24);
		const outView = new DataView(out.buffer);
		for (let b = 0; b < blocks; b++) {
			const src = b * 20;
			const dst = b * 24;
			outView.setFloat32(dst, halfToFloat(input.getUint16(src, true)), true);
			outView.setFloat32(dst + 4, halfToFloat(input.getUint16(src + 2, true)), true);
			out.set(source.subarray(src + 4, src + 20), dst + 8);
		}
		return { data: out, stride: 24, format: 'q4_1', rows, cols };
	}

	if (tensor.type === GGML_TYPE.Q8_0) {
		if (source.byteLength !== blocks * 34) throw new Error(`Tensor ${tensor.name} has an unexpected Q8_0 size.`);
		const out = new Uint8Array(blocks * 36);
		const outView = new DataView(out.buffer);
		for (let b = 0; b < blocks; b++) {
			const src = b * 34;
			const dst = b * 36;
			outView.setFloat32(dst, halfToFloat(input.getUint16(src, true)), true);
			out.set(source.subarray(src + 2, src + 34), dst + 4);
		}
		return { data: out, stride: 36, format: 'q8_0', rows, cols };
	}

	throw new Error(`Cannot repack ${tensor.name}: unsupported type ${GGML_TYPE_NAME[tensor.type] ?? tensor.type}.`);
}
