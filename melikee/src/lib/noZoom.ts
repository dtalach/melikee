/**
 * Web only: keep the page at its own size on phones. Pinch and double-tap
 * zoom are turned off (iOS Safari ignores `user-scalable=no`, so the gesture
 * events are stopped too), and tapping a text field no longer zooms in.
 * Works the same in Safari, Chrome and the home-screen app. Native builds
 * don't zoom, so this does nothing there.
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
  const style = document.createElement('style');
  style.textContent = 'html,body{touch-action:pan-x pan-y;-webkit-text-size-adjust:100%;text-size-adjust:100%}';
  document.head.appendChild(style);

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
