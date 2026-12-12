/**
 * Web only: make the page behave like an app on phones.
 * - It keeps its own size: pinch and double-tap zoom are off (iOS Safari
 *   ignores `user-scalable=no`, so its gesture events are stopped too), and
 *   tapping a text field doesn't zoom in.
 * - Controls don't raise the browser's press-and-hold or right-click menu,
 *   select text or flash grey; text fields still do.
 * Same in Safari, Chrome and the home-screen app; nothing on native builds.
 */
import { Platform } from 'react-native';

let done = false;

export function lockZoom() {
  if (done || Platform.OS !== 'web' || typeof document === 'undefined') return;
  done = true;

  let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'viewport';
    document.head.appendChild(meta);
  }
  meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, shrink-to-fit=no';

  // Scrolling still works in every direction; pinch and double-tap zoom don't.
  // App controls behave like an app: no press-and-hold callout (Paste, Speak,
  // Look Up), no text selection and no grey tap flash. Text fields keep them.
  const style = document.createElement('style');
  style.textContent = [
    'html,body{touch-action:pan-x pan-y;-webkit-text-size-adjust:100%;text-size-adjust:100%}',
    '*{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}',
    'input,textarea,[contenteditable="true"]{-webkit-touch-callout:default;-webkit-user-select:text;user-select:text}',
  ].join('');
  document.head.appendChild(style);

  // No right-click / long-press menu outside text fields.
  document.addEventListener('contextmenu', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.closest('input,textarea,[contenteditable="true"]')) return;
    e.preventDefault();
  });

  // iOS Safari's own pinch gesture events.
  const stop = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('gestureend', stop, { passive: false });
  // Two-finger moves elsewhere (Chrome on iOS uses the same engine; this is the belt to the braces).
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false },
  );
}
