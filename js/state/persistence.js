/**
 * Storage. Files live in IndexedDB, one record each; settings live beside them.
 * If IndexedDB is unavailable the module falls back to localStorage so the app
 * still opens (in private windows, for instance).
 */
const DB_NAME = 'gmogma';
const DB_VERSION = 1;
const FILE_STORE = 'files';
const META_STORE = 'meta';
const FALLBACK_KEY = 'gmogma.fallback';

let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(FILE_STORE)) db.createObjectStore(FILE_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB failed'));
    });
  }
  return dbPromise;
}

async function withStore(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let request;
    try {
      request = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* ------------------------------------------------------------ local fallback */

function readFallback() {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    return raw ? JSON.parse(raw) : { files: [], settings: null };
  } catch (err) {
    return { files: [], settings: null };
  }
}

function writeFallback(data) {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
  } catch (err) {
    /* out of quota — nothing else to do */
  }
}

/* --------------------------------------------------------------------- api */

export async function loadAll() {
  try {
    const files = (await withStore(FILE_STORE, 'readonly', (store) => store.getAll())) || [];
    const settings = (await withStore(META_STORE, 'readonly', (store) => store.get('settings'))) || null;
    return { files, settings };
  } catch (err) {
    const fallback = readFallback();
    return { files: fallback.files || [], settings: fallback.settings || null };
  }
}

export async function saveFile(file) {
  try {
    await withStore(FILE_STORE, 'readwrite', (store) => store.put(file));
  } catch (err) {
    const fallback = readFallback();
    const index = (fallback.files || []).findIndex((f) => f.id === file.id);
    if (index >= 0) fallback.files[index] = file;
    else fallback.files.push(file);
    writeFallback(fallback);
  }
}

export async function removeFileRecord(id) {
  try {
    await withStore(FILE_STORE, 'readwrite', (store) => store.delete(id));
  } catch (err) {
    const fallback = readFallback();
    fallback.files = (fallback.files || []).filter((f) => f.id !== id);
    writeFallback(fallback);
  }
}

export async function saveSettings(settings) {
  try {
    await withStore(META_STORE, 'readwrite', (store) => store.put(settings, 'settings'));
  } catch (err) {
    const fallback = readFallback();
    fallback.settings = settings;
    writeFallback(fallback);
  }
}

export async function storageEstimate() {
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const { usage, quota } = await navigator.storage.estimate();
      return { usage: usage || 0, quota: quota || 0 };
    } catch (err) {
      return { usage: 0, quota: 0 };
    }
  }
  return { usage: 0, quota: 0 };
}

export function fileFootprint(file) {
  try {
    return new Blob([JSON.stringify(file)]).size;
  } catch (err) {
    return 0;
  }
}
