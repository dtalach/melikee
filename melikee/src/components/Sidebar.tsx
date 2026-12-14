/**
 * The big-screen stand-in for the bottom dock: the same four places plus the
 * lime add button, down the left edge. Notifications and Settings sit at the
 * bottom, where a desktop app keeps them.
 */
import type { ReactNode } from 'react';
import { Pressable, View, type PressableStateCallbackType } from 'react-native';

import { useApp } from '@/store/useApp';
import type { Route } from '@/store/types';
import { accent, brand, palette } from '@/theme/tokens';
import { Bell, Gear, People, Plus, TabHome, TabLists, TabMe } from '@/ui/icons';
import { BetaTag, T } from '@/ui/primitives';
import { SIDEBAR } from '@/ui/layout';

/** The web build reports mouse hover too; the types only know about presses. */
type Hover = PressableStateCallbackType & { hovered?: boolean };

type Place = 'feed' | 'lists' | 'people' | 'me' | 'notifs' | 'settings';

export function Sidebar({ route }: { route: Route }) {
  const tab = useApp((s) => s.tab);
  const openCamera = useApp((s) => s.openCamera);
  const friendsBadge = useApp((s) => s.requests.length);
  const unread = useApp((s) => s.notifs.filter((n) => !n.read).length);
  // On a list's page the + adds to that list, as the dock does.
  const here = route.name === 'list' ? route.id : undefined;

  const active = (n: Place) => {
    if (n === 'lists') return route.name === 'lists' || route.name === 'list' || route.name === 'item';
    if (n === 'me') return route.name === 'me' || route.name === 'trash';
    if (n === 'people') return route.name === 'people' || route.name === 'friendList';
    if (n === 'feed') return route.name === 'feed' || route.name === 'ideas';
    return route.name === n;
  };
  const go = (n: Place) => {
    if (n === 'notifs') useApp.setState({ stack: [{ name: 'feed' }, { name: 'notifs' }], sheet: null });
    else if (n === 'settings') useApp.setState({ stack: [{ name: 'me' }, { name: 'settings' }], sheet: null });
    else tab(n);
  };

  const row = (n: Place, label: string, icon: (c: string) => ReactNode, count?: number) => {
    const on = active(n);
    const c = on ? palette.text : palette.soft;
    return (
      <Pressable
        key={n}
        onPress={() => go(n)}
        accessibilityRole="button"
        accessibilityLabel={count ? `${label}, ${count} new` : label}
        accessibilityState={{ selected: on }}
        style={({ hovered, pressed }: Hover) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          height: 44,
          paddingHorizontal: 12,
          borderRadius: 10,
          backgroundColor: on ? palette.inset : hovered ? palette.chip : 'transparent',
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <View style={{ width: 24, alignItems: 'center' }}>{icon(c)}</View>
        <T size={15} w={on ? 500 : 400} color={c} style={{ flex: 1 }}>
          {label}
        </T>
        {count ? (
          <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: brand.pink, alignItems: 'center', justifyContent: 'center' }}>
            <T size={11} w={600} color={brand.white}>
              {count}
            </T>
          </View>
        ) : null}
      </Pressable>
    );
  };

  return (
    <View style={{ width: SIDEBAR, paddingTop: 26, paddingBottom: 20, paddingHorizontal: 14, borderRightWidth: 1, borderRightColor: palette.vio33, backgroundColor: palette.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginBottom: 26 }}>
        <T size={26} w={300} style={{ letterSpacing: -0.9 }}>
          MeLikee
        </T>
        <BetaTag />
      </View>
      <Pressable
        onPress={() => openCamera({ dest: here })}
        accessibilityRole="button"
        accessibilityLabel="Add a shiny"
        accessibilityHint="Opens the camera"
        style={({ hovered, pressed }: Hover) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          height: 48,
          borderRadius: 999,
          marginBottom: 22,
          backgroundColor: accent.add,
          opacity: pressed ? 0.8 : 1,
          boxShadow: hovered ? '0 6px 18px rgba(0,0,0,0.12)' : 'none',
        })}
      >
        <Plus size={20} color={accent.ink} />
        <T size={15} w={500} color={accent.ink}>
          Add a shiny
        </T>
      </Pressable>
      <View style={{ gap: 2 }}>
        {row('feed', 'Home', (c) => <TabHome color={c} />)}
        {row('lists', 'Lists', (c) => <TabLists color={c} />)}
        {row('people', 'Friends', (c) => <People size={22} strokeWidth={1.4} color={c} />, friendsBadge)}
        {row('me', 'Me', (c) => <TabMe color={c} />)}
      </View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 2 }}>
        {row('notifs', 'Notifications', (c) => <Bell size={19} color={c} />, unread)}
        {row('settings', 'Settings', (c) => <Gear size={19} color={c} />)}
      </View>
    </View>
  );
}
