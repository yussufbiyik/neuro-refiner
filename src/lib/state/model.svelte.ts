import { createLocalModelRunner } from '#lib/inference/runner';
import {
	checkCachedModel,
	clearCachedModel,
	formatBytes,
	type CachedModelInfo
} from '#lib/inference/modelCache';
import {
	EngineError,
	type EngineProgress,
	type LocalModelRunner,
	type ModelRuntimeInfo
} from '#lib/inference/types';
import { MODEL_SPEC } from '#lib/core/constants';
import { app } from './app.svelte';
import { field, FIELD_PROBE } from './field.svelte';
import { requestPersistentStorage, storageEstimate } from '#lib/recipes/storage';
import { i18n } from '#lib/i18n/i18n.svelte';

export type ModelStatus =
	| 'checking'
	| 'unsupported'
	| 'not-installed'
	| 'cached'
	| 'initializing'
	| 'downloading'
	| 'ready'
	| 'error';

const CONSENT_KEY = 'neuro-refiner.modelConsent.v1';
const BOOT_KEY = 'neuro-refiner.bootCompleted.v1';

class ModelStore {
	status = $state<ModelStatus>('checking');
	progress = $state<EngineProgress | null>(null);
	cache = $state<CachedModelInfo | null>(null);
	runtime = $state<ModelRuntimeInfo | null>(null);
	error = $state<string | null>(null);
	webgpuAvailable = $state<boolean | null>(null);
	hasConsent = $state(false);
	busy = $state<'chat' | 'benchmark' | null>(null);
	initialized = $state(false);
	storageUsage = $state(0);
	storageQuota = $state(0);
	persisted = $state<boolean | null>(null);
	bootDismissed = $state(false);

	readonly engine: LocalModelRunner;
	private initPromise: Promise<ModelRuntimeInfo | null> | null = null;
	private lastProgressPaint = 0;

	constructor() {
		this.engine = createLocalModelRunner({
			onFatal: (message) => {
				this.status = 'error';
				this.error = message;
				this.runtime = null;
				app.notify(i18n.t('LOCAL RUNTIME FAILED — SEE SYSTEM PANEL'), 'error');
			}
		});
	}

	get isReady(): boolean {
		return this.status === 'ready' && !!this.runtime && this.engine.isReady;
	}

	get isLoading(): boolean {
		return this.status === 'initializing' || this.status === 'downloading' || this.status === 'checking';
	}

	get adapterLabel(): string {
		const adapter = this.runtime?.adapter;
		if (!adapter) return 'NO DEVICE';
		const vendor = adapter.vendor && adapter.vendor !== 'UNSPECIFIED' ? adapter.vendor : '';
		const arch = adapter.architecture && adapter.architecture !== 'UNSPECIFIED' ? adapter.architecture : '';
		const label = [vendor, arch].filter(Boolean).join(' / ');
		return label ? label.toUpperCase() : adapter.description || 'WEBGPU DEVICE';
	}

	get cacheLabel(): string {
		if (!this.cache?.exists) return 'NOT CACHED';
		return `${formatBytes(this.cache.bytes)} CACHED`;
	}

	get progressLabel(): string {
		if (!this.progress) return this.isLoading ? 'INITIALIZING RUNTIME' : 'IDLE';
		return this.progress.message;
	}

	get progressRatio(): number {
		return this.progress?.ratio ?? 0;
	}

	async bootstrap() {
		if (typeof window === 'undefined') return;
		this.hasConsent = localStorage.getItem(CONSENT_KEY) === '1';
		this.webgpuAvailable = typeof navigator !== 'undefined' && !!navigator.gpu;
		const cached = await checkCachedModel();
		this.cache = cached;
		this.refreshStorage();

		if (!this.webgpuAvailable) {
			this.status = 'unsupported';
			this.error =
				'WebGPU is not exposed in this browser. Local neural inference requires WebGPU and hardware acceleration.';
			app.openOverlay('boot');
			return;
		}

		if (cached.exists) {
			this.status = 'cached';
			const bootCompleted = localStorage.getItem(BOOT_KEY) === '1';
			if (bootCompleted) {
				// Returning operator: mount silently while the workstation appears.
				void this.initialize(false);
			} else {
				app.openOverlay('boot');
				void this.initialize(false);
			}
		} else {
			this.status = 'not-installed';
			app.openOverlay('boot');
		}
	}

	async initialize(allowDownload: boolean): Promise<ModelRuntimeInfo | null> {
		if (this.isReady) return this.runtime;
		if (this.initPromise) return this.initPromise;
		this.error = null;
		this.status = allowDownload ? 'downloading' : 'initializing';
		if (allowDownload) {
			this.hasConsent = true;
			localStorage.setItem(CONSENT_KEY, '1');
		}
		this.initPromise = this.runInitialize(allowDownload).finally(() => {
			this.initPromise = null;
		});
		return this.initPromise;
	}

	private async runInitialize(allowDownload: boolean): Promise<ModelRuntimeInfo | null> {
		try {
			const info = await this.engine.initialize({
				allowDownload,
				onProgress: (progress) => {
					const now = performance.now();
					if (progress.stage === 'ready' || now - this.lastProgressPaint > 60) {
						this.lastProgressPaint = now;
						this.progress = progress;
					}
					if (progress.stage === 'downloading') this.status = 'downloading';
					else if (progress.stage === 'checking' && !allowDownload && this.status !== 'cached') this.status = 'initializing';
					else if (progress.stage !== 'checking' && progress.stage !== 'ready') this.status = 'initializing';
				}
			});
			this.status = 'initializing';
			this.progress = { stage: 'compiling', message: 'CALIBRATING NEURAL FIELD', ratio: 0.985 };
			field.setCalibrating(true);
			try {
				const raw = await this.engine.calibrateNeuronField(FIELD_PROBE);
				field.applyRawCalibration(raw, FIELD_PROBE);
			} catch {
				// The model remains usable; the field will identify its readings
				// as uncalibrated fallbacks.
			} finally {
				field.setCalibrating(false);
			}
			this.runtime = info;
			this.status = 'ready';
			this.progress = { stage: 'ready', message: 'LOCAL INFERENCE ONLINE', ratio: 1 };
			this.initialized = true;
			this.error = null;
			this.cache = await checkCachedModel();
			this.refreshStorage();
			if (localStorage.getItem(BOOT_KEY) !== '1') {
				localStorage.setItem(BOOT_KEY, '1');
			}
			app.notify(i18n.t('MODEL ONLINE — {context} TOKEN CONTEXT', { context: info.context.toLocaleString() }), 'ok');
			return info;
		} catch (error) {
			const code = error instanceof EngineError ? error.code : 'UNKNOWN';
			const message = error instanceof Error ? error.message : String(error);
			this.status = code === 'WEBGPU_UNAVAILABLE' || code === 'ADAPTER_UNAVAILABLE' ? 'unsupported' : 'error';
			this.error = message;
			this.runtime = null;
			this.engine.dispose();
			if (code !== 'ABORTED') app.notify(i18n.t('LOCAL RUNTIME UNAVAILABLE'), 'error');
			return null;
		}
	}

	dismissBoot() {
		this.bootDismissed = true;
		app.closeOverlay();
	}

	enterWorkstation() {
		if (this.isReady) {
			localStorage.setItem(BOOT_KEY, '1');
		}
		this.bootDismissed = true;
		app.closeOverlay();
	}

	async releaseRuntime() {
		if (this.engine.isGenerating) {
			app.notify(i18n.t('CANNOT RELEASE GPU WHILE GENERATION IS ACTIVE'), 'warn');
			return;
		}
		this.engine.dispose();
		this.runtime = null;
		this.initialized = false;
		this.status = this.cache?.exists ? 'cached' : 'not-installed';
		this.progress = null;
		app.notify(i18n.t('GPU MEMORY RELEASED — WEIGHTS REMAIN CACHED'), 'info');
	}

	async clearCache() {
		if (this.engine.isGenerating) {
			app.notify(i18n.t('CANNOT CLEAR CACHE WHILE GENERATION IS ACTIVE'), 'warn');
			return;
		}
		this.engine.dispose();
		this.runtime = null;
		this.initialized = false;
		await clearCachedModel();
		this.cache = await checkCachedModel();
		this.status = 'not-installed';
		this.progress = null;
		this.error = null;
		field.resetCalibration();
		app.notify(i18n.t('LOCAL MODEL CACHE CLEARED'), 'info');
	}

	async refreshStorage() {
		const estimate = await storageEstimate();
		if (estimate) {
			this.storageUsage = estimate.usage;
			this.storageQuota = estimate.quota;
		}
		try {
			if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
				this.persisted = await navigator.storage.persisted();
			}
		} catch {
			this.persisted = null;
		}
	}

	async requestPersistence() {
		this.persisted = await requestPersistentStorage();
		await this.refreshStorage();
		app.notify(i18n.t(this.persisted ? 'PERSISTENT STORAGE GRANTED' : 'PERSISTENT STORAGE NOT GRANTED'), this.persisted ? 'ok' : 'warn');
	}

	acquire(owner: 'chat' | 'benchmark'): boolean {
		if (this.busy) return false;
		this.busy = owner;
		return true;
	}

	release(owner: 'chat' | 'benchmark') {
		if (this.busy === owner) this.busy = null;
	}

	requireRuntime(): boolean {
		if (this.isReady) return true;
		app.openOverlay('model');
		app.notify(i18n.t('INITIALIZE THE LOCAL MODEL FIRST'), 'warn');
		return false;
	}
}

export const model = new ModelStore();
export const MODEL_STATIC = MODEL_SPEC;
