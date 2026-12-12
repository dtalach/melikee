/** melikee.app/<handle>/<list>?t=<token> — one shared list, for gifters with the link. */
import { useLocalSearchParams } from 'expo-router';

import { useRescueRedirect } from '@/lib/rescue';
import { resolveList } from '@/lib/links';
import { GifterPage, RemoteGifter } from '@/screens/Gifter';
import { useApp } from '@/store/useApp';

export default function ListRoute() {
  const { handle = '', list = '', t } = useLocalSearchParams<{ handle: string; list: string; t?: string }>();
  const own = useApp((s) => s.onboarded && s.profile.handle === handle.toLowerCase());
  const profileHandle = useApp((s) => s.profile.handle);
  const lists = useApp((s) => s.lists);
  // melikee.app/rescue that reached the app: off to the real rescue page.
  if (useRescueRedirect(handle)) return null;
  if (own) {
    const { listId } = resolveList({ profileHandle, lists }, handle, list, t);
    return <GifterPage listId={listId ?? 'w'} expired={!listId} />;
  }
  return <RemoteGifter handle={handle} list={list} t={t} />;
}
