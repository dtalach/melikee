/**
 * The app: one screen at a time from the navigation stack, with the dock,
 * filing tray, sheets and toast layered above.
 */
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, BackHandler, View } from 'react-native';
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
import { backfillImages, useApp, warmIdeas } from '@/store/useApp';
import type { Route } from '@/store/types';
import { palette } from '@/theme/tokens';
import { Dock } from './Dock';
import { FilingTray } from './FilingTray';
import { Sheets } from './sheets/Sheets';
import { Toast } from './Toast';
import { usePublisher } from './usePublisher';
import { startVault, syncVault } from '@/lib/vault';

const DOCKED: Route['name'][] = ['feed', 'ideas', 'lists', 'list', 'me', 'people', 'friendList', 'settings', 'notifs'];

export function Shell() {
  const onboarded = useApp((s) => s.onboarded);
  // Every account is a verified phone; anyone without one is asked once.
  const verified = useApp((s) => !!s.phone);
  const dockHidden = useApp((s) => s.dockHidden);
  const route = useApp((s) => s.stack[s.stack.length - 1]);
  const sheet = useApp((s) => s.sheet);
  const insets = useSafeAreaInsets();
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
      <View style={{ flex: 1 }}>
        <Onboarding />
        <Toast />
      </View>
    );
  }

  const fullBleed = route.name === 'camera' || route.name === 'gifter';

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
    case 'gifter':
      return <GifterPage listId={route.listId} preview />;
    default:
      return <Home />;
  }
}
