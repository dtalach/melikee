/**
 * Where the app keeps its saved state (lists, shinies, settings) on the
 * device.
 *
 * - The state is one JSON blob, written at most once a second, and straight
 *   away when the app is hidden or closed, so nothing is lost when a phone
 *   puts it away. (Writing it on every change froze the app.)
 * - The shinies' own photos are kept apart, one entry each (see
 *   photoShelf.ts), and only written when they change. The blob stays small
 *   and quick however many photos there are. On loading, they're put back
 *   on their shinies, so the rest of the app never knows.
 * - A photo is always on the shelf before the blob that leaves it out is
 *   written. If the shelf can't be written, photos stay in the blob.
 * - Saved state from before this (photos inside the blob) loads as it is,
 *   and moves its photos to the shelf on the next save.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import type { PersistStorage, StorageValue } from 'zustand/middleware';

import { photoShelf, type PhotoShelf } from './photoShelf';

const WRITE_EVERY_MS = 1000;

type Shiny = { id: number | string; photo?: string };
type Saved = StorageValue<{ items?: Shiny[] } & Record<string, unknown>>;

let shelf: PhotoShelf | null = photoShelf;
/** Photos known to be on the shelf, by shiny id. */
const shelved = new Map<string, string>();

let pending: { name: string; value: Saved } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let again = false;
let watching = false;

/** For tests: use another shelf (or none). */
export function setShelfForTests(s: PhotoShelf | null) {
  shelf = s;
  shelved.clear();
}

function write(name: string, value: Saved) {
  try {
    AsyncStorage.setItem(name, JSON.stringify(value)).catch((e) => console.warn('[save]', e));
  } catch (e) {
    // Out of room, most likely. The account's copy on the server still has everything.
    console.warn('[save]', e);
  }
}

/** Write what's waiting, now. Safe to call any time. */
export function flushSaved() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (busy) {
    again = true;
    return;
  }
  const p = pending;
  pending = null;
  if (!p) return;
  const items = p.value.state?.items;
  if (!shelf || !Array.isArray(items)) return write(p.name, p.value);

  const now = new Map<string, string>();
  for (const i of items) if (typeof i.photo === 'string' && i.photo) now.set(String(i.id), i.photo);
  const put = [...now].filter(([id, ph]) => shelved.get(id) !== ph);
  const del = [...shelved.keys()].filter((id) => !now.has(id));
  const blob: Saved = { ...p.value, state: { ...p.value.state, items: items.map(({ photo: _photo, ...rest }) => rest) } };

  // Nothing new for the shelf: write the blob straight away (no waiting, so a closing page still gets it).
  if (!put.length && !del.length) return write(p.name, blob);

  busy = true;
  const s = shelf;
  void (async () => {
    try {
      if (put.length) await s.put(put);
      for (const [id, ph] of put) shelved.set(id, ph);
      if (del.length) await s.del(del);
      for (const id of del) shelved.delete(id);
      write(p.name, blob);
    } catch (e) {
      // The shelf wouldn't take them: keep the photos in the blob this time.
      console.warn('[save] photos', e);
      write(p.name, p.value);
    } finally {
      busy = false;
      if (again) {
        again = false;
        flushSaved();
      }
    }
  })();
}

function watch() {
  if (watching) return;
  watching = true;
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushSaved());
    window.addEventListener('pagehide', flushSaved);
  } else {
    AppState.addEventListener('change', (st) => st !== 'active' && flushSaved());
  }
}

export function lazyStorage<S>(): PersistStorage<S> {
  return {
    getItem: async (name) => {
      const raw = await AsyncStorage.getItem(name);
      if (!raw) return null;
      const saved = JSON.parse(raw) as Saved;
      const items = saved.state?.items;
      if (shelf && Array.isArray(items)) {
        try {
          const photos = await shelf.all();
          for (const [id, ph] of Object.entries(photos)) shelved.set(id, ph);
          saved.state.items = items.map((i) => (i.photo || !photos[String(i.id)] ? i : { ...i, photo: photos[String(i.id)] }));
        } catch (e) {
          // Can't read the shelf: keep photos in the blob from now on, so none go missing.
          console.warn('[save] photos', e);
          shelf = null;
        }
      }
      return saved as unknown as StorageValue<S>;
    },
    setItem: (name, value) => {
      watch();
      pending = { name, value: value as unknown as Saved };
      // Not pushed back by later changes: a steady stream of them still saves every second.
      if (!timer) timer = setTimeout(flushSaved, WRITE_EVERY_MS);
    },
    removeItem: async (name) => {
      if (pending?.name === name) pending = null;
      await AsyncStorage.removeItem(name);
      if (shelf) await shelf.clear().catch(() => undefined);
      shelved.clear();
    },
  };
}
