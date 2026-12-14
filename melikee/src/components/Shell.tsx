/**
 * The app: one screen at a time from the navigation stack, with the dock,
 * filing tray, sheets and toast layered above.
 */
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, BackHandler, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Camera } from '@/screens/Camera';
import { FriendListScreen } from '@/screens/FriendList';
import { Friends } from '@/screens/Friends';
import { GifterPage } from '@/screens/Gifter';
import { Home } from '@/screens/Home';
import { ItemDetail } from '@/screens/ItemDetail';
import { ListDetail } from '@/screens/ListDetail';
import { Lists } from '@/screens/Lists';
import { Me } from '@/screens/Me';
import { Notifications } from '@/screens/Notifications';
import { Onboarding } from '@/screens/Onboarding';
import { Settings } from '@/screens/Settings';
import { Trash } from '@/screens/Trash';
import { backfillImages, useApp, warmIdeas } from '@/store/useApp';
import type { Route } from '@/store/types';
import { palette } from '@/theme/tokens';
import { Dock } from './Dock';
import { Sidebar } from './Sidebar';
import { FilingTray } from './FilingTray';
import { Sheets } from './sheets/Sheets';
import { Toast } from './Toast';
import { usePublisher } from './usePublisher';
import { autoConnect } from '@/lib/ext';
import { startVault, syncVault } from '@/lib/vault';
import { pageMax, useWide } from '@/ui/layout';

const DOCKED: Route['name'][] = ['feed', 'ideas', 'lists', 'list', 'me', 'people', 'friendList', 'settings', 'notifs'];

export function Shell() {
  const onboarded = useApp((s) => s.onboarded);
  // Every account is a verified phone; anyone without one is asked once.
  const verified = useApp((s) => !!s.phone);
  const dockHidden = useApp((s) => s.dockHidden);
  const route = useApp((s) => s.stack[s.stack.length - 1]);
  const sheet = useApp((s) => s.sheet);
  const insets = useSafeAreaInsets();
  const wide = useWide();
  // Keeps your Friends + link lists live at melikee.app.
  usePublisher();
  // Backs up every list, shiny and setting to the account, so nothing is ever lost.
  useEffect(() => startVault(), []);

  // Friends, requests and what friends share: on open, every minute, and when the app comes back.
  useEffect(() => {
    if (!onboarded || !verified) return;
    const sync = () => {
      void useApp.getState().syncFriends();
      void syncVault();
    };
    sync();
    const every = setInterval(sync, 60_000);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && sync());
    return () => {
      clearInterval(every);
      sub.remove();
    };
  }, [onboarded, verified]);

  // melikee.app/?add=<url> (the Chrome extension): add that link. Kept until
  // the person is signed in, then opened in the found sheet.
  useEffect(() => {
    const add = takeAddParam();
    if (add && onboarded && verified) useApp.getState().addFromLink(add.url, add.page);
  }, [onboarded, verified]);

  // The Chrome extension connects itself to whoever is signed in here (no
  // button), and says so; melikee.app/?connect=ext is its own Connect button,
  // which also reconnects a browser that was disconnected. The add that sent
  // the person here lands as soon as it's connected.
  useEffect(() => {
    if (Platform.OS !== 'web' || !onboarded || !verified) return;
    const force = takeConnectParam();
    const toast = (m: string) => useApp.getState().showToast(m);
    const run = () =>
      void autoConnect(useApp.getState().ownerSecret, force).then((did) => {
        if (did) toast('Chrome extension connected');
      });
    run();
    const on = (e: MessageEvent) => {
      if (e.source !== window) return;
      if (e.data?.type === 'melikee:ext') run();
      else if (e.data?.type === 'melikee:added' && typeof e.data.name === 'string') toast(`Added ${e.data.name} to ${e.data.list} ✓`);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [onboarded, verified]);

  // Gift ideas: have the first page (and the next) ready before the Ideas tab is opened.
  useEffect(() => {
    if (onboarded && verified) warmIdeas();
  }, [onboarded, verified]);

  // Shinies saved before photo lookup existed (or whose lookup failed) get one more try.
  useEffect(() => {
    if (onboarded && verified) void backfillImages();
  }, [onboarded, verified]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const s = useApp.getState();
      if (s.sheet) {
        s.closeSheet();
        return true;
      }
      const top = s.stack[s.stack.length - 1];
      if (top.name === 'camera') {
        if (s.capture.phase !== 'idle') s.resetCapture();
        else s.closeCamera();
        return true;
      }
      if (s.stack.length > 1) {
        s.back();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  if (!onboarded || !verified) {
    return (
      // Big screens: sign-up stays phone-width, in the middle.
      <View style={{ flex: 1, alignItems: 'center', backgroundColor: palette.bg }}>
        <View style={{ flex: 1, width: '100%', maxWidth: wide ? 480 : undefined }}>
          <Onboarding />
          <Toast />
        </View>
      </View>
    );
  }

  const fullBleed = route.name === 'camera' || route.name === 'gifter';

  if (wide) {
    // Big screens: the sidebar on the left, the page in a centred column.
    // The camera keeps a phone-sized stage, the page preview its own layout.
    const camera = route.name === 'camera';
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: camera ? '#000' : palette.bg }}>
        <StatusBar style={camera ? 'light' : 'dark'} />
        {fullBleed ? null : <Sidebar route={route} />}
        <View style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ flex: 1, width: '100%', maxWidth: camera ? 520 : route.name === 'gifter' ? undefined : pageMax(route.name), paddingTop: camera ? 0 : 8 }}>
            <Screen route={route} />
            <FilingTray onCamera={camera} />
            <Toast />
          </View>
        </View>
        {sheet ? <Sheets sheet={sheet} /> : null}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <StatusBar style={route.name === 'camera' ? 'light' : 'dark'} />
      <View style={{ flex: 1, paddingTop: fullBleed ? 0 : insets.top }}>
        <Screen route={route} />
      </View>
      {DOCKED.includes(route.name) && !dockHidden ? <Dock route={route} /> : null}
      <FilingTray onCamera={route.name === 'camera'} />
      <Toast />
      {sheet ? <Sheets sheet={sheet} /> : null}
    </View>
  );
}

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'camera':
      return <Camera />;
    case 'feed':
    case 'ideas':
      return <Home />;
    case 'lists':
      return <Lists />;
    case 'list':
      return <ListDetail id={route.id} key={route.id} />;
    case 'item':
      return <ItemDetail id={route.id} key={route.id} />;
    case 'people':
      return <Friends />;
    case 'friendList':
      return <FriendListScreen id={route.id} />;
    case 'me':
      return <Me />;
    case 'settings':
      return <Settings />;
    case 'notifs':
      return <Notifications />;
    case 'trash':
      return <Trash />;
    case 'gifter':
      return <GifterPage listId={route.listId} preview />;
    default:
      return <Home />;
  }
}

const ADD_KEY = 'melikee-add';

/**
 * The link in ?add= (and what the extension read off that page, in ?page=),
 * moved to session storage so it survives sign-in; handed out once.
 */
function takeAddParam(): { url: string; page?: string } | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const q = new URLSearchParams(window.location.search);
    const fresh = q.get('add');
    if (fresh && /^https?:\/\//i.test(fresh)) {
      const page = q.get('page')?.slice(0, 1500) || undefined;
      window.sessionStorage.setItem(ADD_KEY, JSON.stringify({ url: fresh, page }));
      // The router writes its own copy of the address while it starts up, so
      // clear ?add= now and again once it has settled (a refresh mustn't re-add).
      const clean = () => {
        const u = new URL(window.location.href);
        if (!u.searchParams.has('add') && !u.searchParams.has('page')) return;
        u.searchParams.delete('add');
        u.searchParams.delete('page');
        window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
      };
      clean();
      [50, 400, 1500].forEach((ms) => setTimeout(clean, ms));
    }
    const saved = window.sessionStorage.getItem(ADD_KEY);
    if (!saved) return null;
    const s = useApp.getState();
    if (!s.onboarded || !s.phone) return null;
    window.sessionStorage.removeItem(ADD_KEY);
    // Older builds stored the bare link.
    if (!saved.startsWith('{')) return { url: saved };
    const v = JSON.parse(saved) as { url?: unknown; page?: unknown };
    return typeof v.url === 'string' ? { url: v.url, page: typeof v.page === 'string' ? v.page : undefined } : null;
  } catch {
    return null;
  }
}

const CONNECT_KEY = 'melikee-connect';

/** ?connect=ext, kept (like ?add=) until the person is signed in; handed out once. */
function takeConnectParam(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.get('connect') === 'ext') {
      window.sessionStorage.setItem(CONNECT_KEY, '1');
      u.searchParams.delete('connect');
      window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
    }
    const s = useApp.getState();
    if (!window.sessionStorage.getItem(CONNECT_KEY) || !s.onboarded || !s.phone) return false;
    window.sessionStorage.removeItem(CONNECT_KEY);
    return true;
  } catch {
    return false;
  }
}
