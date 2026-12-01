import {
	LAYERS,
	MAX_NEURON_MULTIPLIER,
	MODEL_SPEC,
	NEURONS_PER_LAYER,
	SYSTEM_PROMPT,
	TOTAL_NEURONS
} from '#lib/core/constants';
import {
	GGML_TYPE,
	GGML_TYPE_NAME,
	numMeta,
	parseGgufHeader,
	readGgufShape,
	repackTensor,
	stringArrayMeta,
	type GgufHeader,
	type GgufShape,
	type GgufTensorInfo,
	type RepackedTensor
} from '#lib/inference/gguf';
import {
	checkCachedModel,
	downloadModel,
	getCachedModelFile,
	readHeaderWindow,
	readTensorBytes
} from '#lib/inference/modelCache';
import { SmolTokenizer, TokenStreamDecoder } from '#lib/inference/tokenizer';
import {
	EngineError,
	type AdapterInfo,
	type ChatMessage,
	type EngineEnvironment,
	type EngineProgress,
	type GenerationHooks,
	type GenerationOptions,
	type GenerationResult,
	type InitializeOptions,
	type LocalModelRunner,
	type ModelRuntimeInfo
} from '#lib/inference/types';
import {
	ADD_WGSL,
	ATTENTION_WGSL,
	EMBED_Q8_WGSL,
	MATVEC_WGSL,
	RMSNORM_WGSL,
	ROPE_KV_WGSL,
	SILU_SCALE_WGSL
} from './shaders';

const HIDDEN = MODEL_SPEC.layers ? 960 : 960; // validated against the artifact
const FFN = 2560;
const HEADS = 15;
const KV_HEADS = 5;
const HEAD_DIM = 64;
const WEIGHT_ALIGN = 256;
const MAX_SEQ = MODEL_SPEC.runtimeContext;
const LOGITS_BYTES = MODEL_SPEC.vocab * 4;
const ATTENTION_SCALE = 1 / Math.sqrt(HEAD_DIM);

interface LoadedTensor {
	name: string;
	offset: number;
	size: number;
	format: RepackedTensor['format'];
	rows: number;
	cols: number;
}

interface LayerBindings {
	attnNorm: GPUBindGroup;
	q: GPUBindGroup;
	k: GPUBindGroup;
	v: GPUBindGroup;
	rope: GPUBindGroup;
	attention: GPUBindGroup;
	o: GPUBindGroup;
	addAttn: GPUBindGroup;
	ffnNorm: GPUBindGroup;
	gate: GPUBindGroup;
	up: GPUBindGroup;
	silu: GPUBindGroup;
	down: GPUBindGroup;
	addMlp: GPUBindGroup;
}

interface Uniforms {
	matvec: Record<string, GPUBuffer>;
	rmsnorm: GPUBuffer;
	silu: GPUBuffer;
	add: GPUBuffer;
	embed: GPUBuffer;
	attention: GPUBuffer;
	rope: GPUBuffer[];
}

interface Pipelines {
	matvecQ4_0: GPUComputePipeline;
	matvecQ4_1: GPUComputePipeline;
	matvecQ8_0: GPUComputePipeline;
	rmsnorm: GPUComputePipeline;
	silu: GPUComputePipeline;
	add: GPUComputePipeline;
	embed: GPUComputePipeline;
	rope: GPUComputePipeline;
	attention: GPUComputePipeline;
}

interface Resources {
	buffers: {
		x: GPUBuffer;
		x2: GPUBuffer;
		norm: GPUBuffer;
		q: GPUBuffer;
		k: GPUBuffer;
		v: GPUBuffer;
		attn: GPUBuffer;
		proj: GPUBuffer;
		gate: GPUBuffer;
		up: GPUBuffer;
		act: GPUBuffer;
		down: GPUBuffer;
		qrot: GPUBuffer;
		logits: GPUBuffer;
		scales: GPUBuffer;
		staging: GPUBuffer;
		calib: GPUBuffer;
		calibStaging: GPUBuffer;
		kv: GPUBuffer;
	};
	weights: GPUBuffer;
	tensors: Map<string, LoadedTensor>;
	uniforms: Uniforms;
	pipelines: Pipelines;
	layerBindings: LayerBindings[];
	finalNorm: GPUBindGroup;
	logitsBind: GPUBindGroup;
}

function align(value: number, alignment: number) {
	return Math.ceil(value / alignment) * alignment;
}

function repackedSize(tensor: GgufTensorInfo): number {
	const values = tensor.dims.reduce((a, b) => a * b, 1);
	if (tensor.dims.length === 1) {
		if (tensor.type !== GGML_TYPE.F32) throw new Error(`Tensor ${tensor.name} must be F32.`);
		return values * 4;
	}
	if (tensor.type === GGML_TYPE.Q4_0) return (values / 32) * 20;
	if (tensor.type === GGML_TYPE.Q4_1) return (values / 32) * 24;
	if (tensor.type === GGML_TYPE.Q8_0) return (values / 32) * 36;
	throw new Error(`Tensor ${tensor.name} uses unsupported ${GGML_TYPE_NAME[tensor.type] ?? tensor.type}.`);
}

function tensorKey(rows: number, cols: number) {
	return `${rows}x${cols}`;
}

function makeXorshift(seed: number) {
	let state = seed >>> 0;
	if (state === 0) state = 0x9e3779b9;
	return () => {
		state ^= state << 13;
		state >>>= 0;
		state ^= state >>> 17;
		state ^= state << 5;
		state >>>= 0;
		return state / 4294967296;
	};
}

function seedFromCrypto(): number {
	if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
		const value = new Uint32Array(1);
		crypto.getRandomValues(value);
		return value[0] || 0x1a2b3c4d;
	}
	return Date.now() >>> 0;
}

/**
 * The concrete local runner. It owns a WebGPU device, a single quantized copy
 * of the weights, one KV cache, and a per-neuron scale buffer. Nothing is sent
 * to a server. The UI only talks to this class through the published methods.
 */
export class WebGpuSmolEngine implements LocalModelRunner {
	private device: GPUDevice | null = null;
	private adapter: GPUAdapter | null = null;
	private adapterInfo: AdapterInfo | null = null;
	private resources: Resources | null = null;
	private tokenizer: SmolTokenizer | null = null;
	private header: GgufHeader | null = null;
	private shape: GgufShape | null = null;
	private initPromise: Promise<ModelRuntimeInfo> | null = null;
	private generating = false;
	private ready = false;
	private runtimeInfo: ModelRuntimeInfo | null = null;
	private disposed = false;
	private environment: EngineEnvironment;
	private layouts: Record<string, GPUBindGroupLayout> | null = null;
	private embedBindGroupCache: GPUBindGroup | null = null;

	constructor(environment: EngineEnvironment = {}) {
		this.environment = environment;
	}

	get isReady() {
		return this.ready && !!this.device && !!this.tokenizer && !!this.resources;
	}

	get isGenerating() {
		return this.generating;
	}

	get info(): ModelRuntimeInfo | null {
		return this.runtimeInfo;
	}

	get tokenizerInfo() {
		return this.tokenizer
			? {
					vocab: this.tokenizer.vocabSize,
					eosTokenId: this.tokenizer.eosTokenId,
					bosTokenId: this.tokenizer.bosTokenId
				}
			: null;
	}

	async initialize(options: InitializeOptions): Promise<ModelRuntimeInfo> {
		if (this.initPromise) return this.initPromise;
		if (this.isReady && this.runtimeInfo) return this.runtimeInfo;
		this.disposed = false;
		this.initPromise = this.initializeInternal(options).finally(() => {
			this.initPromise = null;
		});
		return this.initPromise;
	}

	private emit(
		onProgress: InitializeOptions['onProgress'],
		stage: EngineProgress['stage'],
		message: string,
		ratio: number,
		extra: Partial<EngineProgress> = {}
	) {
		onProgress?.({ stage, message, ratio: Math.max(0, Math.min(1, ratio)), ...extra });
	}

	private async initializeInternal(options: InitializeOptions): Promise<ModelRuntimeInfo> {
		const started = performance.now();
		const { onProgress, signal } = options;
		this.cleanupGpu();
		this.ready = false;
		this.runtimeInfo = null;

		if (typeof navigator === 'undefined' || !navigator.gpu) {
			throw new EngineError(
				'WebGPU is not exposed by this browser. Use a recent Chrome or Edge with hardware acceleration enabled.',
				'WEBGPU_UNAVAILABLE'
			);
		}

		this.emit(onProgress, 'checking', 'PROBING LOCAL MODEL CACHE', 0.015);
		const cached = await checkCachedModel();
		let file: File;
		let usedCache = false;
		if (cached.exists) {
			this.emit(onProgress, 'checking', 'CACHED WEIGHTS VERIFIED', 0.04);
			file = await getCachedModelFile();
			usedCache = true;
		} else if (options.allowDownload) {
			try {
				file = await downloadModel(
					(progress) => {
						this.emit(
							onProgress,
							'downloading',
							progress.stage === 'verifying' ? 'VERIFYING MODEL ARTIFACT' : 'DOWNLOADING MODEL WEIGHTS',
							0.04 + progress.ratio * 0.46,
							{ received: progress.received, total: progress.total }
						);
					},
					signal ?? new AbortController().signal
				);
			} catch (error) {
				if (error instanceof DOMException && error.name === 'AbortError') {
					throw new EngineError('Model download was cancelled.', 'ABORTED');
				}
				throw new EngineError(
					`Could not download the model. ${error instanceof Error ? error.message : String(error)}`,
					'DOWNLOAD_FAILED'
				);
			}
		} else {
			throw new EngineError(
				'No cached model was found. Initialize the model from the SYSTEM panel to download the pinned artifact.',
				'CACHE_MISSING'
			);
		}

		if (signal?.aborted) throw new EngineError('Initialization cancelled.', 'ABORTED');

		this.emit(onProgress, 'reading', 'READING GGUF HEADER', 0.52);
		const headerWindow = await readHeaderWindow(file, 8 * 1024 * 1024);
		let header: GgufHeader;
		try {
			header = parseGgufHeader(headerWindow);
		} catch (error) {
			throw new EngineError(
				`The cached artifact could not be parsed. ${error instanceof Error ? error.message : String(error)}`,
				'UNSUPPORTED_MODEL'
			);
		}
		const shape = readGgufShape(header);
		this.validateModel(header, shape);
		this.emit(onProgress, 'reading', 'VOCABULARY + TENSOR DIRECTORY READY', 0.55);

		const tokens = stringArrayMeta(header.metadata, 'tokenizer.ggml.tokens');
		const merges = stringArrayMeta(header.metadata, 'tokenizer.ggml.merges');
		const tokenTypes = header.metadata['tokenizer.ggml.token_type'];
		const tokenizer = new SmolTokenizer({
			tokens,
			merges,
			tokenTypes: Array.isArray(tokenTypes) ? (tokenTypes as number[]) : undefined,
			bosTokenId: numMeta(header.metadata, 'tokenizer.ggml.bos_token_id'),
			eosTokenId: numMeta(header.metadata, 'tokenizer.ggml.eos_token_id'),
			chatTemplate:
				typeof header.metadata['tokenizer.chat_template'] === 'string'
					? (header.metadata['tokenizer.chat_template'] as string)
					: ''
		});
		this.tokenizer = tokenizer;
		this.emit(onProgress, 'reading', 'TOKENIZER LOADED FROM ARTIFACT', 0.57);

		this.emit(onProgress, 'gpu', 'NEGOTIATING WEBGPU ADAPTER', 0.58);
		if (!navigator.gpu) {
			throw new EngineError('WebGPU disappeared from the browser context.', 'WEBGPU_UNAVAILABLE');
		}
		const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
		if (!adapter) {
			throw new EngineError(
				'No WebGPU adapter could be acquired. Hardware acceleration may be disabled or unsupported.',
				'ADAPTER_UNAVAILABLE'
			);
		}
		const rawInfo = adapter.info ?? (await (adapter as unknown as { requestAdapterInfo?: () => Promise<GPUAdapterInfo> }).requestAdapterInfo?.()) ?? null;
		this.adapterInfo = {
			vendor: rawInfo?.vendor || 'UNSPECIFIED',
			architecture: rawInfo?.architecture || 'UNSPECIFIED',
			device: rawInfo?.device || 'UNSPECIFIED',
			description: rawInfo?.description || 'WEBGPU DEVICE',
			backend: 'WEBGPU'
		};
		let device: GPUDevice;
		try {
			device = await adapter.requestDevice();
		} catch (error) {
			throw new EngineError(
				`WebGPU device creation failed. ${error instanceof Error ? error.message : String(error)}`,
				'ADAPTER_UNAVAILABLE'
			);
		}
		if (this.disposed) {
			device.destroy();
			throw new EngineError('Engine was disposed during initialization.', 'ABORTED');
		}
		this.adapter = adapter;
		this.device = device;
		this.header = header;
		this.shape = shape;
		device.addEventListener('uncapturederror', (event) => {
			const error = (event as GPUUncapturedErrorEvent).error;
			console.error('[NEURO REFINER][WebGPU]', error.message);
		});
		device.lost.then((info) => {
			if (info.reason === 'destroyed' || this.disposed) return;
			this.ready = false;
			this.environment.onFatal?.(
				`WebGPU device was lost (${info.reason}). ${info.message || 'Reinitialize the local runtime.'}`
			);
		});

		this.emit(onProgress, 'gpu', 'COMPILING NEURAL KERNELS', 0.59);
		try {
			await this.validateShaders(device);
		} catch (error) {
			throw error instanceof EngineError
				? error
				: new EngineError(`Shader validation failed. ${String(error)}`, 'UNKNOWN');
		}

		const weightsBytes = header.tensors
			.filter((t) => this.requiredTensorNames(shape).includes(t.name))
			.reduce((total, tensor) => total + align(repackedSize(tensor), WEIGHT_ALIGN), 0);
		if (weightsBytes > device.limits.maxBufferSize) {
			throw new EngineError(
				`This device's maximum buffer size (${Math.round(device.limits.maxBufferSize / 1048576)} MB) is too small for the weights (${Math.round(weightsBytes / 1048576)} MB).`,
				'OUT_OF_MEMORY'
			);
		}

		this.emit(onProgress, 'weights', 'ALLOCATING LOCAL WEIGHT STORE', 0.6);
		let resources: Resources;
		try {
			resources = this.createResources(device, header, shape, weightsBytes);
		} catch (error) {
			throw new EngineError(
				`GPU resource allocation failed. ${error instanceof Error ? error.message : String(error)}`,
				'OUT_OF_MEMORY'
			);
		}
		this.resources = resources;

		const tensors = this.requiredTensorNames(shape);
		for (let i = 0; i < tensors.length; i++) {
			if (signal?.aborted) throw new EngineError('Initialization cancelled.', 'ABORTED');
			const name = tensors[i];
			const info = header.tensors.find((t) => t.name === name);
			if (!info) throw new EngineError(`Required tensor ${name} is absent from the artifact.`, 'UNSUPPORTED_MODEL');
			const loaded = resources.tensors.get(name);
			if (!loaded) throw new EngineError(`Tensor ${name} was not allocated.`, 'UNKNOWN');
			const source = await readTensorBytes(file, header.dataStart, info.offset, info.byteSize);
			let repacked: RepackedTensor;
			try {
				repacked = repackTensor(info, source);
			} catch (error) {
				throw new EngineError(
					`Could not prepare tensor ${name}. ${error instanceof Error ? error.message : String(error)}`,
					'UNSUPPORTED_MODEL'
				);
			}
			if (loaded.size < repacked.data.byteLength) {
				throw new EngineError(`Tensor ${name} overflowed its GPU allocation.`, 'UNKNOWN');
			}
			device.queue.writeBuffer(
				resources.weights,
				loaded.offset,
				repacked.data.buffer as ArrayBuffer,
				repacked.data.byteOffset,
				repacked.data.byteLength
			);
			this.emit(
				onProgress,
				'weights',
				`UPLOADING NEURAL WEIGHTS ${i + 1}/${tensors.length}`,
				0.6 + ((i + 1) / tensors.length) * 0.3
			);
			// Let the browser paint progress during the long read/repack pass.
			if (i % 2 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
		}

		this.emit(onProgress, 'compiling', 'COMPILING NEURAL KERNELS', 0.92);
		this.createBindGroups(device, resources, header, shape);
		this.emit(onProgress, 'compiling', 'CALIBRATING LOCAL RUNTIME', 0.97);

		this.ready = true;
		const kvBytes = resources.buffers.kv.size;
		const now = performance.now();
		this.runtimeInfo = {
			modelId: MODEL_SPEC.id,
			quant: MODEL_SPEC.quant,
			source: MODEL_SPEC.repo,
			revision: MODEL_SPEC.revision,
			sha256: MODEL_SPEC.sha256,
			fileBytes: file.size,
			layers: shape.layers,
			neurons: shape.layers * shape.ffn,
			vocab: shape.vocab,
			context: Math.min(shape.context, MAX_SEQ),
			weightsBytes,
			kvCacheBytes: kvBytes,
			adapter: this.adapterInfo,
			maxBufferSize: device.limits.maxBufferSize,
			maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize,
			cached: usedCache,
			loadedAt: new Date().toISOString(),
			loadMs: now - started
		};
		this.emit(onProgress, 'ready', 'LOCAL INFERENCE ONLINE', 1);
		return this.runtimeInfo;
	}

	private requiredTensorNames(shape: GgufShape): string[] {
		const names = ['token_embd.weight', 'output_norm.weight'];
		for (let layer = 0; layer < shape.layers; layer++) {
			names.push(
				`blk.${layer}.attn_norm.weight`,
				`blk.${layer}.ffn_norm.weight`,
				`blk.${layer}.attn_q.weight`,
				`blk.${layer}.attn_k.weight`,
				`blk.${layer}.attn_v.weight`,
				`blk.${layer}.attn_output.weight`,
				`blk.${layer}.ffn_gate.weight`,
				`blk.${layer}.ffn_up.weight`,
				`blk.${layer}.ffn_down.weight`
			);
		}
		return names;
	}

	private validateModel(header: GgufHeader, shape: GgufShape) {
		if (shape.arch !== 'llama') {
			throw new EngineError(`Unsupported architecture ${shape.arch}. Expected a Llama-style artifact.`, 'UNSUPPORTED_MODEL');
		}
		if (
			shape.layers !== MODEL_SPEC.layers ||
			shape.hidden !== 960 ||
			shape.ffn !== NEURONS_PER_LAYER ||
			shape.heads !== MODEL_SPEC.heads ||
			shape.kvHeads !== MODEL_SPEC.kvHeads ||
			shape.vocab !== MODEL_SPEC.vocab
		) {
			throw new EngineError(
				`This artifact is not the pinned SmolLM2-360M-Instruct geometry (layers=${shape.layers}, hidden=${shape.hidden}, ffn=${shape.ffn}).`,
				'UNSUPPORTED_MODEL'
			);
		}
		if (!header.metadata['tokenizer.ggml.tokens'] || !header.metadata['tokenizer.ggml.merges']) {
			throw new EngineError('The artifact does not contain its tokenizer metadata.', 'UNSUPPORTED_MODEL');
		}

		// The kernels are specialized for this tensor plan. Validate rather than
		// silently interpreting a different quantized artifact as if it were the
		// pinned one.
		const quantized = new Set<number>([GGML_TYPE.Q4_0, GGML_TYPE.Q4_1, GGML_TYPE.Q8_0]);
		const expect = (name: string, dims: number[], types: Set<number>) => {
			const tensor = header.tensors.find((entry) => entry.name === name);
			if (!tensor) throw new EngineError(`Artifact is missing tensor ${name}.`, 'UNSUPPORTED_MODEL');
			if (tensor.dims.length !== dims.length || tensor.dims.some((value, index) => value !== dims[index])) {
				throw new EngineError(
					`Tensor ${name} has unexpected dimensions [${tensor.dims.join(', ')}].`,
					'UNSUPPORTED_MODEL'
				);
			}
			if (!types.has(tensor.type)) {
				throw new EngineError(
					`Tensor ${name} uses unsupported ${GGML_TYPE_NAME[tensor.type] ?? tensor.type} storage.`,
					'UNSUPPORTED_MODEL'
				);
			}
		};
		expect('token_embd.weight', [960, MODEL_SPEC.vocab], new Set([GGML_TYPE.Q8_0]));
		expect('output_norm.weight', [960], new Set([GGML_TYPE.F32]));
		for (let layer = 0; layer < shape.layers; layer++) {
			const p = `blk.${layer}`;
			expect(`${p}.attn_norm.weight`, [960], new Set([GGML_TYPE.F32]));
			expect(`${p}.ffn_norm.weight`, [960], new Set([GGML_TYPE.F32]));
			expect(`${p}.attn_q.weight`, [960, 960], quantized);
			expect(`${p}.attn_k.weight`, [960, MODEL_SPEC.kvHeads * MODEL_SPEC.headDim], quantized);
			expect(`${p}.attn_v.weight`, [960, MODEL_SPEC.kvHeads * MODEL_SPEC.headDim], quantized);
			expect(`${p}.attn_output.weight`, [960, 960], quantized);
			expect(`${p}.ffn_gate.weight`, [960, NEURONS_PER_LAYER], quantized);
			expect(`${p}.ffn_up.weight`, [960, NEURONS_PER_LAYER], quantized);
			expect(`${p}.ffn_down.weight`, [NEURONS_PER_LAYER, 960], quantized);
		}
	}

	private createResources(device: GPUDevice, header: GgufHeader, shape: GgufShape, weightsBytes: number): Resources {
		const makeF32 = (count: number, copyDst = true) =>
			device.createBuffer({
				size: Math.max(4, count * 4),
				usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | (copyDst ? GPUBufferUsage.COPY_DST : 0)
			});
		const x = makeF32(HIDDEN);
		const x2 = makeF32(HIDDEN);
		const norm = makeF32(HIDDEN);
		const q = makeF32(HEADS * HEAD_DIM);
		const k = makeF32(KV_HEADS * HEAD_DIM);
		const v = makeF32(KV_HEADS * HEAD_DIM);
		const attn = makeF32(HEADS * HEAD_DIM);
		const proj = makeF32(HIDDEN);
		const gate = makeF32(FFN);
		const up = makeF32(FFN);
		const act = makeF32(FFN);
		const down = makeF32(HIDDEN);
		const qrot = device.createBuffer({
			size: HEADS * (HEAD_DIM / 2) * 4,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		});
		const logits = makeF32(MODEL_SPEC.vocab);
		const scales = makeF32(TOTAL_NEURONS);
		const staging = device.createBuffer({
			size: LOGITS_BYTES,
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
		});
		const calibBytes = LAYERS * NEURONS_PER_LAYER * 4;
		const calib = device.createBuffer({
			size: calibBytes,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
		});
		const calibStaging = device.createBuffer({
			size: calibBytes,
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
		});
		const kvBytes = LAYERS * 2 * KV_HEADS * MAX_SEQ * (HEAD_DIM / 2) * 4;
		const kv = device.createBuffer({
			size: kvBytes,
			usage: GPUBufferUsage.STORAGE
		});
		const weightBuffer = device.createBuffer({
			size: align(weightsBytes, WEIGHT_ALIGN),
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
		});
		const ones = new Float32Array(TOTAL_NEURONS).fill(1);
		device.queue.writeBuffer(scales, 0, ones);

		const uniforms = this.createUniforms(device, shape);
		const pipelines = this.createPipelines(device);

		let weightOffset = 0;
		const tensors = new Map<string, LoadedTensor>();
		for (const tensor of header.tensors) {
			if (!this.requiredTensorNames(shape).includes(tensor.name)) continue;
			weightOffset = align(weightOffset, WEIGHT_ALIGN);
			const size = repackedSize(tensor);
			const format =
				tensor.type === GGML_TYPE.Q4_0
					? 'q4_0'
					: tensor.type === GGML_TYPE.Q4_1
						? 'q4_1'
						: tensor.type === GGML_TYPE.Q8_0
							? 'q8_0'
							: 'f32';
			tensors.set(tensor.name, {
				name: tensor.name,
				offset: weightOffset,
				size,
				format,
				rows: tensor.dims.length === 2 ? tensor.dims[1] : 1,
				cols: tensor.dims.length === 2 ? tensor.dims[0] : tensor.dims[0]
			});
			weightOffset = align(weightOffset + size, WEIGHT_ALIGN);
		}
		if (weightOffset > weightBuffer.size) {
			throw new Error('Weight store calculation overflowed its allocation.');
		}

		return {
			buffers: {
				x,
				x2,
				norm,
				q,
				k,
				v,
				attn,
				proj,
				gate,
				up,
				act,
				down,
				qrot,
				logits,
				scales,
				staging,
				calib,
				calibStaging,
				kv
			},
			weights: weightBuffer,
			tensors,
			uniforms,
			pipelines,
			layerBindings: [],
			finalNorm: null as unknown as GPUBindGroup,
			logitsBind: null as unknown as GPUBindGroup
		};
	}

	private createUniforms(device: GPUDevice, shape: GgufShape): Uniforms {
		const uniform = (size = 32) =>
			device.createBuffer({
				size: align(size, 16),
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
			});
		const matvec: Record<string, GPUBuffer> = {};
		const writeMatvec = (rows: number, cols: number) => {
			const key = tensorKey(rows, cols);
			if (matvec[key]) return;
			const buffer = uniform(16);
			const data = new Uint32Array([rows, cols, cols / 32, 0]);
			device.queue.writeBuffer(buffer, 0, data);
			matvec[key] = buffer;
		};
		writeMatvec(HIDDEN, HIDDEN);
		writeMatvec(KV_HEADS * HEAD_DIM, HIDDEN);
		writeMatvec(FFN, HIDDEN);
		writeMatvec(HIDDEN, FFN);
		writeMatvec(MODEL_SPEC.vocab, HIDDEN);
		const rmsnorm = uniform(16);
		const rmsData = new ArrayBuffer(16);
		new DataView(rmsData).setUint32(0, HIDDEN, true);
		new DataView(rmsData).setFloat32(4, shape.rmsEpsilon, true);
		device.queue.writeBuffer(rmsnorm, 0, rmsData);
		const silu = uniform(16);
		device.queue.writeBuffer(silu, 0, new Uint32Array([FFN, 0, 0, 0]));
		const add = uniform(16);
		device.queue.writeBuffer(add, 0, new Uint32Array([HIDDEN, 0, 0, 0]));
		const embed = uniform(16);
		device.queue.writeBuffer(embed, 0, new Uint32Array([0, HIDDEN, HIDDEN / 32, 0]));
		const attention = uniform(32);
		device.queue.writeBuffer(attention, 0, new ArrayBuffer(32));
		const rope: GPUBuffer[] = [];
		for (let layer = 0; layer < LAYERS; layer++) {
			const buffer = uniform(32);
			const data = new ArrayBuffer(32);
			const view = new DataView(data);
			view.setUint32(0, 0, true);
			view.setUint32(4, layer, true);
			view.setUint32(8, HEADS, true);
			view.setUint32(12, KV_HEADS, true);
			view.setUint32(16, HEAD_DIM, true);
			view.setUint32(20, MAX_SEQ, true);
			view.setFloat32(24, MODEL_SPEC.ropeTheta, true);
			device.queue.writeBuffer(buffer, 0, data);
			rope.push(buffer);
		}
		return { matvec, rmsnorm, silu, add, embed, attention, rope };
	}

	private async validateShaders(device: GPUDevice) {
		const shaders: [string, string][] = [
			['matvec', MATVEC_WGSL],
			['rmsnorm', RMSNORM_WGSL],
			['silu-scale', SILU_SCALE_WGSL],
			['add', ADD_WGSL],
			['embed', EMBED_Q8_WGSL],
			['rope-kv', ROPE_KV_WGSL],
			['attention', ATTENTION_WGSL]
		];
		for (const [label, code] of shaders) {
			const module = device.createShaderModule({ label, code });
			const info = await module.getCompilationInfo();
			const errors = info.messages.filter((message) => message.type === 'error');
			if (errors.length) {
				throw new EngineError(
					`${label} shader compilation failed: ${errors.map((e) => `${e.lineNum}:${e.linePos} ${e.message}`).join(' | ')}`,
					'UNKNOWN'
				);
			}
		}
	}

	private createPipelines(device: GPUDevice): Pipelines {
		const storageRead: GPUBindGroupLayoutEntry['buffer'] = { type: 'read-only-storage' };
		const storageRW: GPUBindGroupLayoutEntry['buffer'] = { type: 'storage' };
		const uniformBuffer: GPUBindGroupLayoutEntry['buffer'] = { type: 'uniform' };
		const entry = (binding: number, visibility: number, buffer: GPUBindGroupLayoutEntry['buffer']) => ({
			binding,
			visibility,
			buffer: buffer!
		});
		const compute = GPUShaderStage.COMPUTE;
		const matvecLayout = device.createBindGroupLayout({
			label: 'matvec-layout',
			entries: [
				entry(0, compute, uniformBuffer),
				entry(1, compute, storageRead),
				entry(2, compute, storageRead),
				entry(3, compute, storageRW)
			]
		});
		const rmsLayout = device.createBindGroupLayout({
			label: 'rmsnorm-layout',
			entries: [
				entry(0, compute, uniformBuffer),
				entry(1, compute, storageRead),
				entry(2, compute, storageRead),
				entry(3, compute, storageRW)
			]
		});
		const siluLayout = device.createBindGroupLayout({
			label: 'silu-layout',
			entries: [
				entry(0, compute, uniformBuffer),
				entry(1, compute, storageRead),
				entry(2, compute, storageRead),
				entry(3, compute, storageRead),
				entry(4, compute, storageRW),
				entry(5, compute, storageRW)
			]
		});
		const addLayout = device.createBindGroupLayout({
			label: 'add-layout',
			entries: [
				entry(0, compute, uniformBuffer),
				entry(1, compute, storageRead),
				entry(2, compute, storageRead),
				entry(3, compute, storageRW)
			]
		});
		const embedLayout = device.createBindGroupLayout({
			label: 'embed-layout',
			entries: [entry(0, compute, uniformBuffer), entry(1, compute, storageRead), entry(2, compute, storageRW)]
		});
		const ropeLayout = device.createBindGroupLayout({
			label: 'rope-layout',
			entries: [
				entry(0, compute, uniformBuffer),
				entry(1, compute, storageRead),
				entry(2, compute, storageRead),
				entry(3, compute, storageRead),
				entry(4, compute, storageRW),
				entry(5, compute, storageRW)
			]
		});
		const attentionLayout = device.createBindGroupLayout({
			label: 'attention-layout',
			entries: [
				entry(0, compute, uniformBuffer),
				entry(1, compute, storageRead),
				entry(2, compute, storageRead),
				entry(3, compute, storageRW)
			]
		});
		const pipelineLayout = (label: string, layout: GPUBindGroupLayout) =>
			device.createPipelineLayout({ label, bindGroupLayouts: [layout] });
		const matvecPipelineLayout = pipelineLayout('matvec', matvecLayout);

		const matvecModule = device.createShaderModule({ label: 'matvec', code: MATVEC_WGSL });
		const rmsModule = device.createShaderModule({ label: 'rmsnorm', code: RMSNORM_WGSL });
		const siluModule = device.createShaderModule({ label: 'silu-scale', code: SILU_SCALE_WGSL });
		const addModule = device.createShaderModule({ label: 'add', code: ADD_WGSL });
		const embedModule = device.createShaderModule({ label: 'embed', code: EMBED_Q8_WGSL });
		const ropeModule = device.createShaderModule({ label: 'rope-kv', code: ROPE_KV_WGSL });
		const attentionModule = device.createShaderModule({ label: 'attention', code: ATTENTION_WGSL });

		// Compilation is explicitly validated earlier via getCompilationInfo.
		const matvecQ4_0 = device.createComputePipeline({
			label: 'matvec-q4_0',
			layout: matvecPipelineLayout,
			compute: { module: matvecModule, entryPoint: 'matvec_q4_0' }
		});
		const matvecQ4_1 = device.createComputePipeline({
			label: 'matvec-q4_1',
			layout: matvecPipelineLayout,
			compute: { module: matvecModule, entryPoint: 'matvec_q4_1' }
		});
		const matvecQ8_0 = device.createComputePipeline({
			label: 'matvec-q8_0',
			layout: matvecPipelineLayout,
			compute: { module: matvecModule, entryPoint: 'matvec_q8_0' }
		});
		const rmsnorm = device.createComputePipeline({
			label: 'rmsnorm',
			layout: pipelineLayout('rmsnorm', rmsLayout),
			compute: { module: rmsModule, entryPoint: 'main' }
		});
		const silu = device.createComputePipeline({
			label: 'silu-scale',
			layout: pipelineLayout('silu', siluLayout),
			compute: { module: siluModule, entryPoint: 'main' }
		});
		const add = device.createComputePipeline({
			label: 'add',
			layout: pipelineLayout('add', addLayout),
			compute: { module: addModule, entryPoint: 'main' }
		});
		const embed = device.createComputePipeline({
			label: 'embed',
			layout: pipelineLayout('embed', embedLayout),
			compute: { module: embedModule, entryPoint: 'main' }
		});
		const rope = device.createComputePipeline({
			label: 'rope-kv',
			layout: pipelineLayout('rope', ropeLayout),
			compute: { module: ropeModule, entryPoint: 'main' }
		});
		const attention = device.createComputePipeline({
			label: 'attention',
			layout: pipelineLayout('attention', attentionLayout),
			compute: { module: attentionModule, entryPoint: 'main' }
		});

		this.layouts = {
			matvecLayout,
			rmsLayout,
			siluLayout,
			addLayout,
			embedLayout,
			ropeLayout,
			attentionLayout
		};
		return { matvecQ4_0, matvecQ4_1, matvecQ8_0, rmsnorm, silu, add, embed, rope, attention };
	}

	private createBindGroups(device: GPUDevice, resources: Resources, header: GgufHeader, shape: GgufShape) {
		const layouts = this.layouts;
		if (!layouts) throw new Error('Bind group layouts were not retained.');
		const t = (name: string) => {
			const tensor = resources.tensors.get(name);
			if (!tensor) throw new Error(`Missing tensor ${name}.`);
			return tensor;
		};
		const weightBinding = (name: string) => {
			const tensor = t(name);
			return { buffer: resources.weights, offset: tensor.offset, size: tensor.size };
		};
		const bufferBinding = (buffer: GPUBuffer, offset = 0, size?: number) => ({
			buffer,
			offset,
			size: size ?? Math.max(4, buffer.size - offset)
		});
		const scaleStride = NEURONS_PER_LAYER * 4;
		const kvStride = 2 * KV_HEADS * MAX_SEQ * (HEAD_DIM / 2) * 4;
		const matvecBind = (
			weights: string,
			input: GPUBuffer,
			output: GPUBuffer,
			params: GPUBuffer
		) =>
			device.createBindGroup({
				layout: layouts.matvecLayout,
				entries: [
					{ binding: 0, resource: { buffer: params } },
					{ binding: 1, resource: weightBinding(weights) },
					{ binding: 2, resource: bufferBinding(input) },
					{ binding: 3, resource: bufferBinding(output) }
				]
			});

		const buffers = resources.buffers;
		const layerBindings: LayerBindings[] = [];
		for (let layer = 0; layer < shape.layers; layer++) {
			const prefix = `blk.${layer}`;
			const kvOffset = layer * kvStride;
			layerBindings.push({
				attnNorm: device.createBindGroup({
					layout: layouts.rmsLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.rmsnorm } },
						{ binding: 1, resource: bufferBinding(buffers.x) },
						{ binding: 2, resource: weightBinding(`${prefix}.attn_norm.weight`) },
						{ binding: 3, resource: bufferBinding(buffers.norm) }
					]
				}),
				q: matvecBind(`${prefix}.attn_q.weight`, buffers.norm, buffers.q, resources.uniforms.matvec[tensorKey(HIDDEN, HIDDEN)]),
				k: matvecBind(
					`${prefix}.attn_k.weight`,
					buffers.norm,
					buffers.k,
					resources.uniforms.matvec[tensorKey(KV_HEADS * HEAD_DIM, HIDDEN)]
				),
				v: matvecBind(
					`${prefix}.attn_v.weight`,
					buffers.norm,
					buffers.v,
					resources.uniforms.matvec[tensorKey(KV_HEADS * HEAD_DIM, HIDDEN)]
				),
				rope: device.createBindGroup({
					layout: layouts.ropeLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.rope[layer] } },
						{ binding: 1, resource: bufferBinding(buffers.q) },
						{ binding: 2, resource: bufferBinding(buffers.k) },
						{ binding: 3, resource: bufferBinding(buffers.v) },
						{ binding: 4, resource: bufferBinding(buffers.qrot) },
						{ binding: 5, resource: bufferBinding(buffers.kv, kvOffset, kvStride) }
					]
				}),
				attention: device.createBindGroup({
					layout: layouts.attentionLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.attention } },
						{ binding: 1, resource: bufferBinding(buffers.qrot) },
						{ binding: 2, resource: bufferBinding(buffers.kv, kvOffset, kvStride) },
						{ binding: 3, resource: bufferBinding(buffers.attn) }
					]
				}),
				o: matvecBind(`${prefix}.attn_output.weight`, buffers.attn, buffers.proj, resources.uniforms.matvec[tensorKey(HIDDEN, HIDDEN)]),
				addAttn: device.createBindGroup({
					layout: layouts.addLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.add } },
						{ binding: 1, resource: bufferBinding(buffers.x) },
						{ binding: 2, resource: bufferBinding(buffers.proj) },
						{ binding: 3, resource: bufferBinding(buffers.x2) }
					]
				}),
				ffnNorm: device.createBindGroup({
					layout: layouts.rmsLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.rmsnorm } },
						{ binding: 1, resource: bufferBinding(buffers.x2) },
						{ binding: 2, resource: weightBinding(`${prefix}.ffn_norm.weight`) },
						{ binding: 3, resource: bufferBinding(buffers.norm) }
					]
				}),
				gate: matvecBind(`${prefix}.ffn_gate.weight`, buffers.norm, buffers.gate, resources.uniforms.matvec[tensorKey(FFN, HIDDEN)]),
				up: matvecBind(`${prefix}.ffn_up.weight`, buffers.norm, buffers.up, resources.uniforms.matvec[tensorKey(FFN, HIDDEN)]),
				silu: device.createBindGroup({
					layout: layouts.siluLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.silu } },
						{ binding: 1, resource: bufferBinding(buffers.gate) },
						{ binding: 2, resource: bufferBinding(buffers.up) },
						{ binding: 3, resource: bufferBinding(buffers.scales, layer * scaleStride, scaleStride) },
						{ binding: 4, resource: bufferBinding(buffers.act) },
						{ binding: 5, resource: bufferBinding(buffers.calib, layer * scaleStride, scaleStride) }
					]
				}),
				down: matvecBind(
					`${prefix}.ffn_down.weight`,
					buffers.act,
					buffers.down,
					resources.uniforms.matvec[tensorKey(HIDDEN, FFN)]
				),
				addMlp: device.createBindGroup({
					layout: layouts.addLayout,
					entries: [
						{ binding: 0, resource: { buffer: resources.uniforms.add } },
						{ binding: 1, resource: bufferBinding(buffers.x2) },
						{ binding: 2, resource: bufferBinding(buffers.down) },
						{ binding: 3, resource: bufferBinding(buffers.x) }
					]
				})
			});
		}

		resources.layerBindings = layerBindings;
		resources.finalNorm = device.createBindGroup({
			layout: layouts.rmsLayout,
			entries: [
				{ binding: 0, resource: { buffer: resources.uniforms.rmsnorm } },
				{ binding: 1, resource: bufferBinding(buffers.x) },
				{ binding: 2, resource: weightBinding('output_norm.weight') },
				{ binding: 3, resource: bufferBinding(buffers.norm) }
			]
		});
		resources.logitsBind = matvecBind(
			'token_embd.weight',
			buffers.norm,
			buffers.logits,
			resources.uniforms.matvec[tensorKey(MODEL_SPEC.vocab, HIDDEN)]
		);
		void header;
	}

	private writeScales(scales: Float32Array | null) {
		if (!this.device || !this.resources) throw new EngineError('Engine is not ready.', 'NOT_READY');
		const output = new Float32Array(TOTAL_NEURONS);
		if (scales) {
			if (scales.length !== TOTAL_NEURONS) {
				throw new EngineError('Neuron scale vector does not match the model field.', 'UNKNOWN');
			}
			for (let i = 0; i < TOTAL_NEURONS; i++) {
				const v = scales[i];
				output[i] = Number.isFinite(v) ? Math.min(MAX_NEURON_MULTIPLIER, Math.max(0, v)) : 1;
			}
		} else {
			output.fill(1);
		}
		this.device.queue.writeBuffer(this.resources.buffers.scales, 0, output);
	}

	private updateTokenUniforms(tokenId: number, position: number) {
		if (!this.device || !this.resources) return;
		const { uniforms } = this.resources;
		this.device.queue.writeBuffer(uniforms.embed, 0, new Uint32Array([tokenId, HIDDEN, HIDDEN / 32, 0]));
		const attn = new ArrayBuffer(32);
		const view = new DataView(attn);
		view.setUint32(0, position + 1, true);
		view.setUint32(4, MAX_SEQ, true);
		view.setUint32(8, HEADS, true);
		view.setUint32(12, KV_HEADS, true);
		view.setUint32(16, HEAD_DIM, true);
		view.setUint32(20, HEADS / KV_HEADS, true);
		view.setFloat32(24, ATTENTION_SCALE, true);
		this.device.queue.writeBuffer(uniforms.attention, 0, attn);
		for (let layer = 0; layer < LAYERS; layer++) {
			const rope = new ArrayBuffer(32);
			const ropeView = new DataView(rope);
			ropeView.setUint32(0, position, true);
			ropeView.setUint32(4, layer, true);
			ropeView.setUint32(8, HEADS, true);
			ropeView.setUint32(12, KV_HEADS, true);
			ropeView.setUint32(16, HEAD_DIM, true);
			ropeView.setUint32(20, MAX_SEQ, true);
			ropeView.setFloat32(24, MODEL_SPEC.ropeTheta, true);
			this.device.queue.writeBuffer(uniforms.rope[layer], 0, rope);
		}
	}

	private run(pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, bindGroup: GPUBindGroup, x: number, y = 1) {
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, bindGroup);
		pass.dispatchWorkgroups(x, y, 1);
	}

	private async forward(tokenId: number, position: number, wantLogits: boolean): Promise<Float32Array | null> {
		if (!this.device || !this.resources) throw new EngineError('Engine is not ready.', 'NOT_READY');
		const device = this.device;
		const resources = this.resources;
		const buffers = resources.buffers;
		const pipelines = resources.pipelines;
		this.updateTokenUniforms(tokenId, position);
		const encoder = device.createCommandEncoder({ label: `token-${position}` });
		const pass = encoder.beginComputePass({ label: `neural-field-${position}` });

		this.run(pass, pipelines.embed, this.embedBindGroup(), 1);
		for (let layer = 0; layer < LAYERS; layer++) {
			const b = resources.layerBindings[layer];
			this.run(pass, pipelines.rmsnorm, b.attnNorm, 1);
			const qWeight = resources.tensors.get(`blk.${layer}.attn_q.weight`)!;
			const kWeight = resources.tensors.get(`blk.${layer}.attn_k.weight`)!;
			this.run(pass, this.matvecPipeline(qWeight.format), b.q, Math.ceil(HIDDEN / 4));
			this.run(pass, this.matvecPipeline(kWeight.format), b.k, Math.ceil((KV_HEADS * HEAD_DIM) / 4));
			this.run(pass, this.matvecPipeline(kWeight.format), b.v, Math.ceil((KV_HEADS * HEAD_DIM) / 4));
			this.run(pass, pipelines.rope, b.rope, Math.ceil((HEADS * (HEAD_DIM / 2) + KV_HEADS * (HEAD_DIM / 2) * 2) / 128));
			this.run(pass, pipelines.attention, b.attention, HEADS);
			const oWeight = resources.tensors.get(`blk.${layer}.attn_output.weight`)!;
			this.run(pass, this.matvecPipeline(oWeight.format), b.o, Math.ceil(HIDDEN / 4));
			this.run(pass, pipelines.add, b.addAttn, Math.ceil(HIDDEN / 256));
			this.run(pass, pipelines.rmsnorm, b.ffnNorm, 1);
			const gateWeight = resources.tensors.get(`blk.${layer}.ffn_gate.weight`)!;
			const upWeight = resources.tensors.get(`blk.${layer}.ffn_up.weight`)!;
			this.run(pass, this.matvecPipeline(gateWeight.format), b.gate, Math.ceil(FFN / 4));
			this.run(pass, this.matvecPipeline(upWeight.format), b.up, Math.ceil(FFN / 4));
			this.run(pass, pipelines.silu, b.silu, Math.ceil(FFN / 128));
			const downWeight = resources.tensors.get(`blk.${layer}.ffn_down.weight`)!;
			this.run(pass, this.matvecPipeline(downWeight.format), b.down, Math.ceil(HIDDEN / 4));
			this.run(pass, pipelines.add, b.addMlp, Math.ceil(HIDDEN / 256));
		}
		if (wantLogits) {
			this.run(pass, pipelines.rmsnorm, resources.finalNorm, 1);
			this.run(pass, pipelines.matvecQ8_0, resources.logitsBind, Math.ceil(MODEL_SPEC.vocab / 4));
		}
		pass.end();
		if (wantLogits) {
			encoder.copyBufferToBuffer(buffers.logits, 0, buffers.staging, 0, LOGITS_BYTES);
		}
		device.queue.submit([encoder.finish()]);
		if (!wantLogits) return null;
		await buffers.staging.mapAsync(GPUMapMode.READ);
		const copy = new Float32Array(buffers.staging.getMappedRange().slice(0));
		buffers.staging.unmap();
		return copy;
	}

	private matvecPipeline(format: RepackedTensor['format']): GPUComputePipeline {
		const pipelines = this.resources!.pipelines;
		if (format === 'q4_0') return pipelines.matvecQ4_0;
		if (format === 'q4_1') return pipelines.matvecQ4_1;
		return pipelines.matvecQ8_0;
	}

	private embedBindGroup(): GPUBindGroup {
		if (this.embedBindGroupCache) return this.embedBindGroupCache;
		if (!this.device || !this.resources) throw new EngineError('Engine is not ready.', 'NOT_READY');
		const layouts = this.layouts;
		if (!layouts) throw new EngineError('Engine bind group layouts are not ready.', 'NOT_READY');
		const weight = this.resources.tensors.get('token_embd.weight')!;
		this.embedBindGroupCache = this.device.createBindGroup({
			layout: layouts.embedLayout,
			entries: [
				{ binding: 0, resource: { buffer: this.resources.uniforms.embed } },
				{
					binding: 1,
					resource: {
						buffer: this.resources.weights,
						offset: weight.offset,
						size: weight.size
					}
				},
				{ binding: 2, resource: { buffer: this.resources.buffers.x } }
			]
		});
		return this.embedBindGroupCache;
	}

	private prepareMessages(messages: ChatMessage[], budget: number): { messages: ChatMessage[]; truncated: boolean } {
		const systemMessage = messages.find((m) => m.role === 'system');
		const system = systemMessage?.content || SYSTEM_PROMPT;
		let conversation = messages.filter((m) => m.role !== 'system');
		if (!conversation.length) conversation = [{ role: 'user', content: 'Hello.' }];
		let truncated = false;
		const count = (list: ChatMessage[]) =>
			this.tokenizer!.encodeChat([{ role: 'system', content: system }, ...list], {
				addGenerationPrompt: true
			}).length;
		while (conversation.length > 1 && count(conversation) > budget) {
			// Drop the oldest turn, preserving the last user request.
			conversation = conversation.slice(conversation[0].role === 'user' && conversation[1]?.role === 'assistant' ? 2 : 1);
			truncated = true;
		}
		if (count(conversation) > budget) {
			// A single oversized prompt: retain the tail of its content. This is a
			// deliberate local-only safety valve; the UI reports the truncation.
			const last = { ...conversation[conversation.length - 1] };
			let content = last.content;
			let guard = 0;
			while (count([...conversation.slice(0, -1), { ...last, content }]) > budget && content.length > 64 && guard < 20) {
				content = content.slice(Math.ceil(content.length * 0.25));
				guard++;
			}
			conversation = [...conversation.slice(0, -1), { ...last, content }];
			truncated = true;
		}
		return { messages: [{ role: 'system', content: system }, ...conversation], truncated };
	}

	async generate(
		messages: ChatMessage[],
		options: GenerationOptions,
		hooks: GenerationHooks = {},
		signal?: AbortSignal
	): Promise<GenerationResult> {
		if (!this.isReady || !this.device || !this.resources || !this.tokenizer) {
			throw new EngineError('The local model is not initialized.', 'NOT_READY');
		}
		if (this.generating) throw new EngineError('The local engine is already generating.', 'BUSY');
		this.generating = true;
		const started = performance.now();
		try {
			const maxSeq = Math.min(this.runtimeInfo?.context ?? MAX_SEQ, MAX_SEQ);
			const requestedTokens = Math.max(1, Math.min(Math.floor(options.maxNewTokens) || 1, 512));
			const prepared = this.prepareMessages(messages, maxSeq - Math.min(requestedTokens, 384) - 4);
			if (prepared.truncated) {
				hooks.onWarning?.('Context window reached. Oldest conversation turns were omitted.');
			}
			const promptTokens = this.tokenizer.encodeChat(prepared.messages, { addGenerationPrompt: true });
			const maxNew = Math.max(1, Math.min(requestedTokens, maxSeq - promptTokens.length - 1));
			if (promptTokens.length + 1 >= maxSeq) {
				throw new EngineError('The prompt is too long for the local context window.', 'UNKNOWN');
			}
			const recentWindow = 64;
			const recent = promptTokens.slice(-recentWindow);
			const temperature = Number.isFinite(options.temperature) ? options.temperature : 0;
			const topP = Math.min(1, Math.max(0.01, Number.isFinite(options.topP) ? options.topP : 1));
			const repetition = Math.min(2, Math.max(1, Number.isFinite(options.repetitionPenalty) ? options.repetitionPenalty : 1));
			const random = makeXorshift(seedFromCrypto());
			const stream = new TokenStreamDecoder(this.tokenizer);

			this.writeScales(options.neuronScales);
			const prefillStarted = performance.now();
			let logits: Float32Array | null = null;
			for (let i = 0; i < promptTokens.length; i++) {
				if (signal?.aborted) {
					return {
						text: '',
						tokenIds: [],
						promptTokens: promptTokens.length,
						completionTokens: 0,
						prefillMs: performance.now() - prefillStarted,
						generationMs: 0,
						totalMs: performance.now() - started,
						tokensPerSecond: 0,
						stopReason: 'aborted',
						interventionApplied: !!options.neuronScales
					};
				}
				logits = await this.forward(promptTokens[i], i, i === promptTokens.length - 1);
				if (i % 4 === 0 || i === promptTokens.length - 1) hooks.onPrefill?.(i + 1, promptTokens.length);
			}
			const prefillMs = performance.now() - prefillStarted;
			if (!logits) throw new EngineError('Prefill produced no logits.', 'UNKNOWN');

			const generationStarted = performance.now();
			let text = '';
			const tokenIds: number[] = [];
			let stopReason: GenerationResult['stopReason'] = 'length';
			let currentToken = this.sample(logits, temperature, topP, repetition, recent, random);
			let position = promptTokens.length;
			let firstToken = true;
			for (let emitted = 0; emitted < maxNew; emitted++) {
				if (signal?.aborted) {
					stopReason = 'aborted';
					break;
				}
				if (this.tokenizer.isSpecial(currentToken) || currentToken === this.tokenizer.eosTokenId) {
					stopReason = 'eos';
					break;
				}
				tokenIds.push(currentToken);
				recent.push(currentToken);
				if (recent.length > recentWindow) recent.shift();
				const chunk = stream.push(currentToken);
				if (chunk) {
					if (firstToken) {
						firstToken = false;
						hooks.onFirstToken?.();
					}
					text += chunk;
				}
				hooks.onToken?.(chunk, currentToken, tokenIds.length);
				if (tokenIds.length >= maxNew) {
					stopReason = 'length';
					break;
				}
				if (position >= maxSeq) {
					stopReason = 'length';
					break;
				}
				logits = await this.forward(currentToken, position, true);
				position++;
				if (!logits) throw new EngineError('Token forward pass produced no logits.', 'UNKNOWN');
				currentToken = this.sample(logits, temperature, topP, repetition, recent, random);
			}
			const generationMs = performance.now() - generationStarted;
			const totalMs = performance.now() - started;
			text += stream.finish();
			return {
				text,
				tokenIds,
				promptTokens: promptTokens.length,
				completionTokens: tokenIds.length,
				prefillMs,
				generationMs,
				totalMs,
				tokensPerSecond: generationMs > 0 ? tokenIds.length / (generationMs / 1000) : 0,
				stopReason,
				interventionApplied: !!options.neuronScales
			};
		} finally {
			this.generating = false;
		}
	}

	private sample(
		logits: Float32Array,
		temperature: number,
		topP: number,
		repetition: number,
		recent: number[],
		random: () => number
	): number {
		if (repetition > 1.0001) {
			const seen = new Set<number>();
			for (let i = recent.length - 1; i >= 0; i--) {
				const token = recent[i];
				if (seen.has(token)) continue;
				seen.add(token);
				const value = logits[token];
				logits[token] = value > 0 ? value / repetition : value * repetition;
			}
		}
		if (temperature <= 0.01) {
			let best = 0;
			let bestValue = -Infinity;
			for (let i = 0; i < logits.length; i++) {
				if (logits[i] > bestValue) {
					bestValue = logits[i];
					best = i;
				}
			}
			return best;
		}

		// Select the top 64 logits with a tiny min-heap, then apply temperature
		// and nucleus sampling over that shortlist. This keeps per-token CPU work
		// bounded on low-end machines.
		const TOP = 64;
		const heapValues = new Float64Array(TOP).fill(-Infinity);
		const heapTokens = new Uint32Array(TOP);
		let heapSize = 0;
		const push = (value: number, token: number) => {
			if (heapSize < TOP) {
				let i = heapSize++;
				heapValues[i] = value;
				heapTokens[i] = token;
				while (i > 0) {
					const parent = (i - 1) >> 1;
					if (heapValues[parent] <= heapValues[i]) break;
					const tv = heapValues[parent];
					const tt = heapTokens[parent];
					heapValues[parent] = heapValues[i];
					heapTokens[parent] = heapTokens[i];
					heapValues[i] = tv;
					heapTokens[i] = tt;
					i = parent;
				}
			} else if (value > heapValues[0]) {
				heapValues[0] = value;
				heapTokens[0] = token;
				let i = 0;
				for (;;) {
					const left = i * 2 + 1;
					const right = left + 1;
					let smallest = i;
					if (left < heapSize && heapValues[left] < heapValues[smallest]) smallest = left;
					if (right < heapSize && heapValues[right] < heapValues[smallest]) smallest = right;
					if (smallest === i) break;
					const tv = heapValues[i];
					const tt = heapTokens[i];
					heapValues[i] = heapValues[smallest];
					heapTokens[i] = heapTokens[smallest];
					heapValues[smallest] = tv;
					heapTokens[smallest] = tt;
					i = smallest;
				}
			}
		};
		for (let i = 0; i < logits.length; i++) push(logits[i], i);
		const candidates = Array.from({ length: heapSize }, (_, i) => ({
			token: heapTokens[i],
			value: heapValues[i]
		})).sort((a, b) => b.value - a.value);
		const maxValue = candidates[0]?.value ?? 0;
		let sum = 0;
		for (const candidate of candidates) {
			candidate.value = Math.exp((candidate.value - maxValue) / temperature);
			sum += candidate.value;
		}
		if (!Number.isFinite(sum) || sum <= 0) return candidates[0]?.token ?? 0;
		const sorted = candidates.map((c) => ({ token: c.token, p: c.value / sum }));
		let cumulative = 0;
		let cutoff = sorted.length;
		for (let i = 0; i < sorted.length; i++) {
			cumulative += sorted[i].p;
			if (cumulative >= topP) {
				cutoff = i + 1;
				break;
			}
		}
		const kept = sorted.slice(0, cutoff);
		const keepSum = kept.reduce((a, c) => a + c.p, 0);
		let draw = random() * keepSum;
		for (const candidate of kept) {
			draw -= candidate.p;
			if (draw <= 0) return candidate.token;
		}
		return kept[kept.length - 1]?.token ?? 0;
	}

	countChatTokens(messages: ChatMessage[]): number {
		if (!this.tokenizer) return 0;
		try {
			const hasSystem = messages.some((message) => message.role === 'system');
			const list = hasSystem ? messages : [{ role: 'system' as const, content: SYSTEM_PROMPT }, ...messages];
			return this.tokenizer.encodeChat(list, { addGenerationPrompt: true }).length;
		} catch {
			return 0;
		}
	}

	/**
	 * Capture the last-token MLP activation of every layer for a fixed probe.
	 * The result is a layer-major Float32Array of 32 × 2,560 values. The UI
	 * normalizes it into field readings. This is real activation data, not a
	 * decorative pseudo-random field.
	 */
	async calibrateNeuronField(probe = 'The field is', signal?: AbortSignal): Promise<Float32Array> {
		if (!this.isReady || !this.device || !this.resources || !this.tokenizer) {
			throw new EngineError('The local model is not initialized.', 'NOT_READY');
		}
		if (this.generating) throw new EngineError('The local engine is busy.', 'BUSY');
		if (signal?.aborted) throw new EngineError('Field calibration aborted.', 'ABORTED');
		const tokens = this.tokenizer.encodePlain(probe);
		if (!tokens.length) throw new EngineError('Calibration probe produced no tokens.', 'UNKNOWN');
		this.generating = true;
		try {
			this.writeScales(null);
			for (let i = 0; i < tokens.length; i++) {
				if (signal?.aborted) throw new EngineError('Field calibration aborted.', 'ABORTED');
				await this.forward(tokens[i], i, false);
			}
			if (signal?.aborted) throw new EngineError('Field calibration aborted.', 'ABORTED');
			const buffers = this.resources.buffers;
			const bytes = LAYERS * NEURONS_PER_LAYER * 4;
			const encoder = this.device.createCommandEncoder({ label: 'field-calibration' });
			encoder.copyBufferToBuffer(buffers.calib, 0, buffers.calibStaging, 0, bytes);
			this.device.queue.submit([encoder.finish()]);
			await buffers.calibStaging.mapAsync(GPUMapMode.READ);
			const raw = new Float32Array(buffers.calibStaging.getMappedRange().slice(0));
			buffers.calibStaging.unmap();
			return raw;
		} finally {
			this.generating = false;
		}
	}

	dispose() {
		this.disposed = true;
		this.ready = false;
		this.generating = false;
		this.runtimeInfo = null;
		this.cleanupGpu();
	}

	private cleanupGpu() {
		this.embedBindGroupCache = null;
		this.layouts = null;
		try {
			this.device?.destroy();
		} catch {
			/* noop */
		}
		this.device = null;
		this.adapter = null;
		this.resources = null;
		this.ready = false;
	}
}

/**
 * The engine owns its bind group layouts privately; this comment marks the end
 * of the WebGPU runner. No UI code reaches into the device or its buffers.
 */
