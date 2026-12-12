/**
 * The bottom dock: Home · Lists · shutter · Friends · Me. Home holds both
 * For you (gift ideas) and Friends (the Feed).
 *
 * Touching the + opens the full-screen camera straight away (Say mode is one
 * swipe away in the camera); new shinies go to the list used last, or to the
 * list on screen. Holding it (450ms) opens
 * the camera straight into Say mode; letting go captures.
 */
import * as Haptics from 'expo-haptics';
import { Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useApp } from '@/store/useApp';
import type { Route } from '@/store/types';
import { accent, brand, palette } from '@/theme/tokens';
import { Plus, People, TabHome, TabLists, TabMe } from '@/ui/icons';
import { Breathe } from '@/ui/motion';
import { T, Tap } from '@/ui/primitives';

/** The white Mono dock: outline icons, a small dot under the active tab, the lime + in the middle. */
export function Dock({ route }: { route: Route; light?: boolean }) {
  const insets = useSafeAreaInsets();
  const tab = useApp((s) => s.tab);
  const openCamera = useApp((s) => s.openCamera);
  const firstRun = useApp((s) => s.firstRun);
  const friendsBadge = useApp((s) => s.requests.length > 0);
  // On a list's page the + adds to that list (and it becomes the list used last).
  const here = route.name === 'list' ? route.id : undefined;
  const active = (n: string) => {
    if (n === 'lists') return route.name === 'lists' || route.name === 'list';
    if (n === 'me') return route.name === 'me' || route.name === 'settings';
    if (n === 'people') return route.name === 'people';
    if (n === 'feed') return route.name === 'feed' || route.name === 'ideas';
    return route.name === n;
  };
  const color = (n: string) => (active(n) ? palette.text : palette.muted);

  // The camera opens the moment a finger touches the +, not when it lifts:
  // no waiting, and no long press for the browser to turn into its own menu.
  const onPressIn = () => {
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    openCamera({ dest: here });
  };

  const item = (n: 'feed' | 'ideas' | 'lists' | 'people' | 'me', label: string, icon: React.ReactNode, badge?: boolean) => (
    <Tap
      onPress={() => tab(n)}
      accessibilityLabel={label}
      accessibilityState={{ selected: active(n) }}
      style={{ flex: 1, alignItems: 'center', gap: 3, paddingTop: 9 }}
    >
      {icon}
      <T size={11} w={active(n) ? 500 : 400} color={color(n)}>
        {label}
      </T>
      <View style={{ width: 4, height: 4, borderRadius: 2, marginTop: 1, backgroundColor: active(n) ? palette.text : 'transparent' }} />
      {badge ? (
        <View style={{ position: 'absolute', top: 7, left: '50%', marginLeft: 7, width: 9, height: 9, borderRadius: 5, backgroundColor: brand.pink, borderWidth: 2, borderColor: palette.bg }} />
      ) : null}
    </Tap>
  );

  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingHorizontal: 8,
        paddingBottom: Math.max(insets.bottom, 12) + 4,
        backgroundColor: palette.dock,
        borderTopWidth: 1,
        borderTopColor: palette.vio33,
        zIndex: 5,
      }}
    >
      {item('feed', 'Home', <TabHome color={color('feed')} />)}
      {item('lists', 'Lists', <TabLists color={color('lists')} />)}
      <Breathe on={firstRun} period={3400} style={{ marginTop: 2 }}>
        {/* A 72px target around the 52px circle, so a slightly-off tap still counts. */}
        <Pressable
          onPressIn={onPressIn}
          // A plain tap too: some touch paths on the web only report the press, not its start.
          onPress={onPressIn}
          accessibilityRole="button"
          accessibilityLabel="Add a shiny"
          accessibilityHint="Opens the camera"
          style={{ width: 72, height: 72, marginTop: -10, marginBottom: -10, marginHorizontal: -4, alignItems: 'center', justifyContent: 'center' }}
        >
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: accent.add, alignItems: 'center', justifyContent: 'center' }}>
            <Plus color={accent.ink} />
          </View>
        </Pressable>
      </Breathe>
      {item('people', 'Friends', <People size={22} strokeWidth={1.4} color={color('people')} />, friendsBadge)}
      {item('me', 'Me', <TabMe color={color('me')} />)}
    </View>
  );
}

