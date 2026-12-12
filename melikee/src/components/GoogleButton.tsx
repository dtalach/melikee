/**
 * Google's own "Continue with Google" button (Google Identity Services), web
 * only. It hands back an ID token (`credential`) for /api/auth to check.
 * Renders nothing until EXPO_PUBLIC_GOOGLE_CLIENT_ID is set, and on native.
 */
import { useEffect, useId, useRef } from 'react';
import { Platform, View } from 'react-native';

export const GOOGLE_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? '';
export const googleAvailable = () => Platform.OS === 'web' && !!GOOGLE_CLIENT_ID;

type Gis = {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: 'popup'; auto_select?: boolean; cancel_on_tap_outside?: boolean }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    };
  };
};
const gis = () => (globalThis as unknown as { google?: Gis }).google;

let loading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (gis()?.accounts?.id) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('gis'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

// Google keeps one callback per page; the button on screen owns it.
let current: ((credential: string) => void) | null = null;
let initialized = false;

export function GoogleButton({ onCredential, text = 'continue_with', width = 320 }: { onCredential: (credential: string) => void; text?: 'continue_with' | 'signin_with' | 'signup_with'; width?: number }) {
  const id = `g-btn-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const latest = useRef(onCredential);
  useEffect(() => {
    latest.current = onCredential;
  });

  useEffect(() => {
    if (!googleAvailable()) return;
    let live = true;
    current = (c) => latest.current(c);
    loadGis()
      .then(() => {
        const g = gis();
        const el = document.getElementById(id);
        if (!live || !g || !el) return;
        if (!initialized) {
          g.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, ux_mode: 'popup', auto_select: false, cancel_on_tap_outside: true, callback: (r) => r.credential && current?.(r.credential) });
          initialized = true;
        }
        el.innerHTML = '';
        g.accounts.id.renderButton(el, { type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text, logo_alignment: 'center', width });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id, text, width]);

  if (!googleAvailable()) return null;
  return <View nativeID={id} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }} />;
}
