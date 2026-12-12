/**
 * melikee.app/rescue is a static page (public/rescue/) that reads what a
 * browser has saved without starting the app. If an address meant for it ever
 * lands in the app instead (as a "handle"), hand it straight over.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';

export const isRescue = (handle: string) => handle.trim().toLowerCase().replace(/[^a-z]/g, '') === 'rescue';

export function useRescueRedirect(handle: string) {
  const go = isRescue(handle);
  useEffect(() => {
    if (go && Platform.OS === 'web' && typeof window !== 'undefined') window.location.replace(`/rescue/index.html?v=${Date.now()}`);
  }, [go]);
  return go;
}
