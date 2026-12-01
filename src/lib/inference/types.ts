export type EngineStage =
	| 'idle'
	| 'checking'
	| 'downloading'
	| 'reading'
	| 'gpu'
	| 'weights'
	| 'compiling'
	| 'ready'
	| 'error';

export interface EngineProgress {
	stage: EngineStage;
	message: string;
	ratio: number;
	received?: number;
	total?: number;
}

export interface AdapterInfo {
	vendor: string;
	architecture: string;
	device: string;
	description: string;
	backend: 'WEBGPU';
}

export interface ModelRuntimeInfo {
	modelId: string;
	quant: string;
	source: string;
	revision: string;
	sha256: string;
	fileBytes: number;
	layers: number;
	neurons: number;
	vocab: number;
	context: number;
	weightsBytes: number;
	kvCacheBytes: number;
	adapter: AdapterInfo;
	maxBufferSize: number;
	maxStorageBufferBindingSize: number;
	cached: boolean;
	loadedAt: string;
	loadMs: number;
}

export interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export interface GenerationOptions {
	maxNewTokens: number;
	temperature: number;
	topP: number;
	repetitionPenalty: number;
	/** One value per MLP neuron, ordered layer-major. `null` is baseline. */
	neuronScales: Float32Array | null;
}

export interface GenerationHooks {
	onPrefill?: (done: number, total: number) => void;
	onToken?: (text: string, tokenId: number, count: number) => void;
	onFirstToken?: () => void;
	onWarning?: (message: string) => void;
}

export interface GenerationResult {
	text: string;
	tokenIds: number[];
	promptTokens: number;
	completionTokens: number;
	prefillMs: number;
	generationMs: number;
	totalMs: number;
	tokensPerSecond: number;
	stopReason: 'eos' | 'length' | 'aborted';
	interventionApplied: boolean;
}

export class EngineError extends Error {
	constructor(
		message: string,
		readonly code:
			| 'WEBGPU_UNAVAILABLE'
			| 'ADAPTER_UNAVAILABLE'
			| 'DEVICE_LOST'
			| 'CACHE_MISSING'
			| 'DOWNLOAD_FAILED'
			| 'UNSUPPORTED_MODEL'
			| 'OUT_OF_MEMORY'
			| 'NOT_READY'
			| 'BUSY'
			| 'ABORTED'
			| 'UNKNOWN'
	) {
		super(message);
		this.name = 'EngineError';
	}
}

export interface InitializeOptions {
	allowDownload: boolean;
	signal?: AbortSignal;
	onProgress?: (progress: EngineProgress) => void;
}

export interface EngineEnvironment {
	onFatal?: (message: string) => void;
}

/**
 * The interface the workstation UI depends on. A different local inference
 * backend can replace the WebGPU runner without touching the screens or the
 * recipe format, as long as it accepts per-neuron scale vectors.
 */
export interface LocalModelRunner {
	readonly isReady: boolean;
	readonly isGenerating: boolean;
	readonly info: ModelRuntimeInfo | null;
	initialize(options: InitializeOptions): Promise<ModelRuntimeInfo>;
	generate(
		messages: ChatMessage[],
		options: GenerationOptions,
		hooks?: GenerationHooks,
		signal?: AbortSignal
	): Promise<GenerationResult>;
	countChatTokens(messages: ChatMessage[]): number;
	calibrateNeuronField(probe?: string, signal?: AbortSignal): Promise<Float32Array>;
	dispose(): void;
}
