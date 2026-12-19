/**
 * The shinies' own photos (small JPEG data URIs), kept on the device apart
 * from the rest of the saved state, one entry per shiny. Keeping them out of
 * the main blob keeps that blob small and fast to write, and off the
 * browser's ~5 MB localStorage limit.
 *
 * Web: IndexedDB. Native: one AsyncStorage key per photo.
 * `null` where neither works (some private browsing modes): photos then stay
 * in the main blob, as before.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export type PhotoShelf = {
  /** Every photo, by shiny id. */
  all(): Promise<Record<string, string>>;
  put(entries: [string, string][]): Promise<void>;
  del(ids: string[]): Promise<void>;
  clear(): Promise<void>;
};

const DB = 'melikee-photos';
const STORE = 'photos';
const PREFIX = 'melikee-photo:';

function idbShelf(): PhotoShelf | null {
  if (typeof indexedDB === 'undefined') return null;
  let opening: Promise<IDBDatabase> | null = null;
  const db = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('photo store blocked'));
    }).catch((e) => {
      opening = null;
      throw e;
    }));
  const tx = async (mode: IDBTransactionMode, work: (s: IDBObjectStore) => void) => {
    const t = (await db()).transaction(STORE, mode);
    work(t.objectStore(STORE));
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('photo write aborted'));
    });
  };
  return {
    async all() {
      const out: Record<string, string> = {};
      await tx('readonly', (s) => {
        const req = s.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return;
          if (typeof c.value === 'string') out[String(c.key)] = c.value;
          c.continue();
        };
      });
      return out;
    },
    put: (entries) => tx('readwrite', (s) => entries.forEach(([k, v]) => s.put(v, k))),
    del: (ids) => tx('readwrite', (s) => ids.forEach((k) => s.delete(k))),
    clear: () => tx('readwrite', (s) => s.clear()),
  };
}

const asyncShelf: PhotoShelf = {
  async all() {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
    const out: Record<string, string> = {};
    for (const [k, v] of await AsyncStorage.multiGet(keys)) if (v) out[k.slice(PREFIX.length)] = v;
    return out;
  },
  put: (entries) => AsyncStorage.multiSet(entries.map(([k, v]) => [PREFIX + k, v])),
  del: (ids) => AsyncStorage.multiRemove(ids.map((k) => PREFIX + k)),
  async clear() {
    await AsyncStorage.multiRemove((await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX)));
  },
};

export const photoShelf: PhotoShelf | null = Platform.OS === 'web' ? idbShelf() : asyncShelf;
