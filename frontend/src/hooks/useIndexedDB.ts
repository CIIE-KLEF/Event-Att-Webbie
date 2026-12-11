import { useCallback, useEffect, useRef } from 'react';

const DB_NAME = 'ciie-portal';
const STORE_NAME = 'drafts';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function useDraftAutosave(key: string) {
  const dbRef = useRef<IDBDatabase | null>(null);

  const saveDraft = useCallback(
    async (draft: unknown) => {
      try {
        if (!dbRef.current) {
          dbRef.current = await openDB();
        }
        const tx = dbRef.current.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(draft, key);
      } catch {
        // IndexedDB unavailable (Safari private mode etc.) — drafts silently disabled
      }
    },
    [key]
  );

  const loadDraft = useCallback(async (): Promise<unknown> => {
    try {
      if (!dbRef.current) {
        dbRef.current = await openDB();
      }
      return await new Promise((resolve) => {
        const tx = dbRef.current!.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }, [key]);

  const clearDraft = useCallback(async () => {
    try {
      if (!dbRef.current) {
        dbRef.current = await openDB();
      }
      const tx = dbRef.current.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
    } catch {
      // no-op
    }
  }, [key]);

  // Autosave loop — debounced by caller via saveDraft, this just schedules the periodic save
  useEffect(() => {
    if (dbRef.current) return;
    let active = true;
    openDB()
      .then((db) => {
        if (active) dbRef.current = db;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return { saveDraft, loadDraft, clearDraft };
}
