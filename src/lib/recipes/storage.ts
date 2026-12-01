import type { Recipe } from './schema';

const DB_NAME = 'neuro-refiner.workstation.v2';
const DB_VERSION = 1;
const RECIPE_STORE = 'recipes';
const KV_STORE = 'kv';

let databasePromise: Promise<IDBDatabase> | null = null;

/** Strip Svelte reactive proxies before IndexedDB structured cloning. */
function toPlain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function openDatabase(): Promise<IDBDatabase> {
	if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable.'));
	if (databasePromise) return databasePromise;
	databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains(RECIPE_STORE)) {
				database.createObjectStore(RECIPE_STORE, { keyPath: 'id' });
			}
			if (!database.objectStoreNames.contains(KV_STORE)) {
				database.createObjectStore(KV_STORE);
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Could not open local recipe storage.'));
	});
	return databasePromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Local storage operation failed.'));
	});
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject(transaction.error ?? new Error('Local storage transaction failed.'));
		transaction.onabort = () => reject(transaction.error ?? new Error('Local storage transaction was aborted.'));
	});
}

export async function saveRecipe(recipe: Recipe): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(RECIPE_STORE, 'readwrite');
	transaction.objectStore(RECIPE_STORE).put(toPlain(recipe));
	await transactionDone(transaction);
}

export async function listRecipes(): Promise<Recipe[]> {
	const database = await openDatabase();
	const transaction = database.transaction(RECIPE_STORE, 'readonly');
	const recipes = await requestToPromise(transaction.objectStore(RECIPE_STORE).getAll() as IDBRequest<Recipe[]>);
	return recipes;
}

export async function deleteRecipe(id: string): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(RECIPE_STORE, 'readwrite');
	transaction.objectStore(RECIPE_STORE).delete(id);
	await transactionDone(transaction);
}

export async function putKv<T>(key: string, value: T): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(KV_STORE, 'readwrite');
	transaction.objectStore(KV_STORE).put(toPlain(value), key);
	await transactionDone(transaction);
}

export async function getKv<T>(key: string): Promise<T | null> {
	const database = await openDatabase();
	const transaction = database.transaction(KV_STORE, 'readonly');
	const result = await requestToPromise(transaction.objectStore(KV_STORE).get(key) as IDBRequest<T | undefined>);
	return result ?? null;
}

export async function deleteKv(key: string): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(KV_STORE, 'readwrite');
	transaction.objectStore(KV_STORE).delete(key);
	await transactionDone(transaction);
}

export const ACTIVE_RECIPE_KEY = 'active-recipe';

export async function saveActiveRecipe(recipe: Recipe): Promise<void> {
	await putKv(ACTIVE_RECIPE_KEY, {
		savedAt: new Date().toISOString(),
		recipe
	});
}

export async function loadActiveRecipe(): Promise<Recipe | null> {
	const doc = await getKv<{ savedAt: string; recipe: Recipe }>(ACTIVE_RECIPE_KEY);
	return doc?.recipe ?? null;
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
	if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
	const estimate = await navigator.storage.estimate();
	return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
}

export async function requestPersistentStorage(): Promise<boolean | null> {
	if (typeof navigator === 'undefined' || !navigator.storage?.persist) return null;
	try {
		return await navigator.storage.persist();
	} catch {
		return null;
	}
}
