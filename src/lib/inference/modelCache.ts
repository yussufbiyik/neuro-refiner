import { MODEL_DOWNLOAD_URL, MODEL_SPEC } from '#lib/core/constants';

const ROOT_DIR = 'goodnumbers';
const MODEL_FILENAME = 'smollm2-360m-instruct-q4_0.gguf';
const META_FILENAME = 'smollm2-360m-instruct-q4_0.meta.json';

export interface CachedModelMeta {
	modelId: string;
	revision: string;
	file: string;
	bytes: number;
	sha256: string;
	quant: string;
	source: string;
	downloadedAt: string;
}

export interface CachedModelInfo {
	exists: boolean;
	bytes: number;
	meta: CachedModelMeta | null;
}

export interface DownloadProgress {
	received: number;
	total: number;
	ratio: number;
	stage: 'fetching' | 'writing' | 'verifying';
}

async function rootDirectory(): Promise<FileSystemDirectoryHandle> {
	if (!navigator.storage?.getDirectory) {
		throw new Error('OPFS is unavailable. Use a Chromium-based browser with persistent storage enabled.');
	}
	return navigator.storage.getDirectory();
}

async function modelDirectory(create = false): Promise<FileSystemDirectoryHandle> {
	const root = await rootDirectory();
	return root.getDirectoryHandle(ROOT_DIR, { create });
}

export async function checkCachedModel(): Promise<CachedModelInfo> {
	try {
		const dir = await modelDirectory(false);
		const fileHandle = await dir.getFileHandle(MODEL_FILENAME);
		const file = await fileHandle.getFile();
		let meta: CachedModelMeta | null = null;
		try {
			const metaHandle = await dir.getFileHandle(META_FILENAME);
			meta = JSON.parse(await (await metaHandle.getFile()).text()) as CachedModelMeta;
		} catch {
			meta = null;
		}
		const valid =
			file.size === MODEL_SPEC.bytes &&
			!!meta &&
			meta.bytes === MODEL_SPEC.bytes &&
			meta.modelId === MODEL_SPEC.id &&
			meta.sha256 === MODEL_SPEC.sha256 &&
			meta.revision === MODEL_SPEC.revision;
		return { exists: valid, bytes: file.size, meta };
	} catch {
		return { exists: false, bytes: 0, meta: null };
	}
}

export async function getCachedModelFile(): Promise<File> {
	const dir = await modelDirectory(false);
	const handle = await dir.getFileHandle(MODEL_FILENAME);
	const file = await handle.getFile();
	if (file.size !== MODEL_SPEC.bytes) {
		throw new Error('Cached model file is incomplete. Clear the cache and download it again.');
	}
	return file;
}

export async function downloadModel(
	onProgress: (progress: DownloadProgress) => void,
	signal: AbortSignal
): Promise<File> {
	const dir = await modelDirectory(true);
	const fileHandle = await dir.getFileHandle(MODEL_FILENAME, { create: true });
	const writable = await fileHandle.createWritable();

	try {
		const response = await fetch(MODEL_DOWNLOAD_URL, { signal, cache: 'no-store' });
		if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status}).`);
		if (!response.body) throw new Error('Model download stream is unavailable.');
		const headerLength = Number(response.headers.get('content-length') ?? 0);
		const total = headerLength > 0 ? headerLength : MODEL_SPEC.bytes;
		const reader = response.body.getReader();
		let received = 0;
		let lastReport = 0;
		onProgress({ received: 0, total, ratio: 0, stage: 'fetching' });
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (signal.aborted) throw new DOMException('Download aborted.', 'AbortError');
			await writable.write(value);
			received += value.byteLength;
			const now = performance.now();
			if (now - lastReport > 120) {
				lastReport = now;
				onProgress({
					received,
					total,
					ratio: Math.min(0.995, received / total),
					stage: 'fetching'
				});
			}
		}
		await writable.close();
		const file = await fileHandle.getFile();
		if (file.size !== MODEL_SPEC.bytes) {
			throw new Error(`Model size mismatch after download (${file.size.toLocaleString()} bytes).`);
		}
		onProgress({ received: file.size, total: file.size, ratio: 0.998, stage: 'verifying' });
		const meta: CachedModelMeta = {
			modelId: MODEL_SPEC.id,
			revision: MODEL_SPEC.revision,
			file: MODEL_SPEC.file,
			bytes: file.size,
			sha256: MODEL_SPEC.sha256,
			quant: MODEL_SPEC.quant,
			source: MODEL_SPEC.repo,
			downloadedAt: new Date().toISOString()
		};
		const metaHandle = await dir.getFileHandle(META_FILENAME, { create: true });
		const metaWritable = await metaHandle.createWritable();
		await metaWritable.write(JSON.stringify(meta, null, 2));
		await metaWritable.close();
		onProgress({ received: file.size, total: file.size, ratio: 1, stage: 'verifying' });
		return file;
	} catch (error) {
		try {
			await writable.abort();
		} catch {
			/* noop */
		}
		try {
			await dir.removeEntry(MODEL_FILENAME);
		} catch {
			/* noop */
		}
		throw error;
	}
}

export async function readHeaderWindow(file: File, size = 4 * 1024 * 1024): Promise<Uint8Array> {
	const end = Math.min(file.size, size);
	return new Uint8Array(await file.slice(0, end).arrayBuffer());
}

export async function readTensorBytes(file: File, dataStart: number, offset: number, bytes: number): Promise<Uint8Array> {
	const start = dataStart + offset;
	const end = Math.min(file.size, start + bytes);
	if (end - start !== bytes) throw new Error('Cached model is truncated.');
	return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

export async function clearCachedModel(): Promise<void> {
	try {
		const dir = await modelDirectory(false);
		for (const name of [MODEL_FILENAME, META_FILENAME]) {
			try {
				await dir.removeEntry(name);
			} catch {
				/* noop */
			}
		}
	} catch {
		/* noop */
	}
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
	if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
	if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${bytes} B`;
}
