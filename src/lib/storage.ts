import type { StoredLifeList } from "./life-list";

const DB_NAME = "lifer-atlas-db";
const STORE_NAME = "lifelist";
const RECORD_KEY = "current";
const FALLBACK_KEY = "lifer-atlas-current-v1";

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadStoredLifeList(): Promise<StoredLifeList | null> {
  const db = await openDb();
  if (db) {
    try {
      const value = await new Promise<StoredLifeList | null>(resolve => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve((req.result as StoredLifeList | undefined) ?? null);
        req.onerror = () => resolve(null);
      });
      db.close();
      if (value && Array.isArray(value.entries)) return value;
    } catch {
      db.close();
    }
  }
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLifeList;
    return parsed && Array.isArray(parsed.entries) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveStoredLifeList(data: StoredLifeList): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(data, RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      try {
        localStorage.removeItem(FALLBACK_KEY);
      } catch {}
      return;
    } catch {
      db.close();
    }
  }
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
  } catch {}
}

export async function clearStoredLifeList(): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      await new Promise<void>(resolve => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
    db.close();
  }
  try {
    localStorage.removeItem(FALLBACK_KEY);
  } catch {}
}
