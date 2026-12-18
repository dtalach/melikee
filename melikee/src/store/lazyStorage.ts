/**
 * Where the app keeps its saved state (lists, shinies, photos, settings) on
 * the device. The whole state is one JSON blob; with photos it runs to
 * megabytes, so writing it on every change froze the app (hundreds of ms
 * each time, many times while it starts up and syncs).
 *
 * This writes the latest state at most once a second, and straight away
 * when the app is hidden or closed, so nothing is lost when a phone puts
 * it away.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import type { PersistStorage, StorageValue } from 'zustand/middleware';

const WRITE_EVERY_MS = 1000;

let pending: { name: string; value: StorageValue<unknown> } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

/** Write what's waiting, now. Safe to call any time. */
export function flushSaved() {
  if (timer) clearTimeout(timer);
  timer = null;
  const p = pending;
  pending = null;
  if (!p) return;
  try {
    AsyncStorage.setItem(p.name, JSON.stringify(p.value)).catch((e) => console.warn('[save]', e));
  } catch (e) {
    // Out of room, most likely. The account's copy on the server still has everything.
    console.warn('[save]', e);
  }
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
      return raw ? (JSON.parse(raw) as StorageValue<S>) : null;
    },
    setItem: (name, value) => {
      watch();
      pending = { name, value: value as StorageValue<unknown> };
      // Not pushed back by later changes: a steady stream of them still saves every second.
      if (!timer) timer = setTimeout(flushSaved, WRITE_EVERY_MS);
    },
    removeItem: async (name) => {
      if (pending?.name === name) pending = null;
      await AsyncStorage.removeItem(name);
    },
  };
}
