import { isValidVibeProfile, vibeProfileKey, type NeuronVibeProfile } from './types';

const DB_NAME = 'neuro-refiner.vibes';
const DB_VERSION = 1;
const STORE = 'profiles';

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
	if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable.'));
	if (databasePromise) return databasePromise;
	databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains(STORE)) {
				database.createObjectStore(STORE, { keyPath: 'key' });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Could not open vibe storage.'));
	});
	return databasePromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Vibe storage operation failed.'));
	});
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject(transaction.error ?? new Error('Vibe storage transaction failed.'));
		transaction.onabort = () => reject(transaction.error ?? new Error('Vibe storage transaction was aborted.'));
	});
}

export async function loadVibeProfile(): Promise<NeuronVibeProfile | null> {
	try {
		const database = await openDatabase();
		const transaction = database.transaction(STORE, 'readonly');
		const record = await requestToPromise(
			transaction.objectStore(STORE).get(vibeProfileKey()) as IDBRequest<NeuronVibeProfile | undefined>
		);
		return isValidVibeProfile(record) ? record : null;
	} catch {
		return null;
	}
}

export async function saveVibeProfile(profile: NeuronVibeProfile): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(STORE, 'readwrite');
	transaction.objectStore(STORE).put(profile);
	await transactionDone(transaction);
}
