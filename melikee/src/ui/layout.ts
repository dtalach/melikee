/**
 * Big screens (a laptop or desktop browser, an iPad held sideways): a sidebar
 * instead of the bottom dock, pages in a centred column, more tiles per row
 * and sheets as centred dialogs. Phones never see any of it — everything
 * below WIDE_AT is the phone layout, unchanged.
 */
import { Platform, useWindowDimensions, type DimensionValue, type ViewStyle } from 'react-native';

import type { Route } from '@/store/types';

export const WIDE_AT = 900;
export const SIDEBAR = 236;

export function useWide() {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= WIDE_AT;
}

/** How wide each page's column may get: grids get room, reading pages stay narrow. */
export function pageMax(route: Route['name']): number {
  switch (route) {
    case 'feed':
    case 'ideas':
    case 'lists':
    case 'list':
    case 'friendList':
    case 'me':
      return 1080;
    case 'item':
      return 980;
    default:
      return 680;
  }
}

/**
 * A wrapping grid of `cols` tiles a row, `gap` apart. On a phone it returns
 * null and the screen keeps its own two-up layout.
 */
export function useGrid(cols: number, gap: number): { row: ViewStyle; w: DimensionValue } | null {
  const wide = useWide();
  if (!wide) return null;
  return {
    row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-start', columnGap: gap },
    w: `calc((100% - ${gap * (cols - 1)}px) / ${cols})` as DimensionValue,
  };
}
