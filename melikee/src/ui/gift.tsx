/**
 * Occasion decorations. Christmas: a red ribbon crossing a card with a bow on
 * the knot (the Feed's countdown and the Christmas board). Birthday: cake
 * sprinkles scattered over the Birthday board.
 */
import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

export const RIBBON = '#d3263a';
export const RIBBON_DARK = '#a51b2c';
/** The Christmas board's day-count badge. */
export const XMAS_GREEN = '#2f9e5b';

/** A two-loop bow with tails. 60×48 at scale 1. */
export function Bow({ width = 78 }: { width?: number }) {
  return (
    <Svg width={width} height={(width * 48) / 60} viewBox="0 0 60 48">
      <Path d="M27 22 C 16 6, 2 8, 6 20 C 9 29, 20 27, 27 22 Z" fill={RIBBON} stroke={RIBBON_DARK} strokeWidth={1.2} />
      <Path d="M33 22 C 44 6, 58 8, 54 20 C 51 29, 40 27, 33 22 Z" fill={RIBBON} stroke={RIBBON_DARK} strokeWidth={1.2} />
      <Path d="M28 25 L 20 44 L 25 41 L 28 46 L 30 27 Z" fill={RIBBON} stroke={RIBBON_DARK} strokeWidth={1} />
      <Path d="M32 25 L 40 44 L 35 41 L 32 46 L 30 27 Z" fill={RIBBON} stroke={RIBBON_DARK} strokeWidth={1} />
      <Path d="M25 18 h10 a3 3 0 0 1 3 3 v3 a3 3 0 0 1 -3 3 h-10 a3 3 0 0 1 -3 -3 v-3 a3 3 0 0 1 3 -3 z" fill={RIBBON_DARK} />
    </Svg>
  );
}

/**
 * The ribbon and bow, laid over the parent (which clips them with
 * overflow: hidden). `right` and `top` place the centre of the crossing.
 */
export function GiftWrap({ right, top, band = 12, bow = 78 }: { right: number; top: number; band?: number; bow?: number }) {
  const bowH = (bow * 48) / 60;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: top - band / 2, height: band, backgroundColor: RIBBON, borderTopWidth: 1, borderBottomWidth: 1, borderColor: RIBBON_DARK }} />
      <View style={{ position: 'absolute', top: 0, bottom: 0, right: right - band / 2, width: band, backgroundColor: RIBBON, borderLeftWidth: 1, borderRightWidth: 1, borderColor: RIBBON_DARK }} />
      {/* The knot sits at (30, 22.5) of the bow's 60×48 box. */}
      <View style={{ position: 'absolute', top: top - bowH * (22.5 / 48), right: right - bow / 2 }}>
        <Bow width={bow} />
      </View>
    </View>
  );
}

/** [x, y, rotation, colour] in a 168×125 board; circles have no rotation. */
const SPRINKLES: [number, number, number, string][] = [
  [74, 17, 30, '#ff3d8b'],
  [96, 31, -40, '#ffb020'],
  [60, 45, 70, '#4aa8ff'],
  [114, 53, -10, '#ff3d8b'],
  [84, 65, 50, '#2f9e5b'],
  [144, 69, 20, '#ffb020'],
  [34, 31, -60, '#ffb020'],
  [128, 89, -35, '#4aa8ff'],
  [102, 97, 80, '#ff3d8b'],
  [70, 87, 15, '#111111'],
  [154, 105, -70, '#ff3d8b'],
  [122, 21, 60, '#111111'],
  [48, 65, -25, '#ff3d8b'],
  [88, 113, 35, '#ffb020'],
];
const DOTS: [number, number, string][] = [
  [102, 76, '#ff3d8b'],
  [52, 22, '#4aa8ff'],
  [136, 44, '#2f9e5b'],
  [74, 100, '#ff3d8b'],
];

/**
 * Birthday cake sprinkles scattered over whatever they sit in (the parent
 * clips them): the Birthday board, or the black birthday card on the Feed
 * (`dark`: the black sprinkles turn white, and they stay in the open space
 * to the right of the text). Same-size pieces spread to fit.
 */
export function Sprinkles({ dark }: { dark?: boolean }) {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  // On the Feed card they keep to the open right side, clear of the text.
  const [x0, x1, y0, y1] = dark ? [0.52, 0.94, 0.18, 0.7] : [0, 1, 0, 1];
  const sx = (x: number) => (box ? (x0 + (x / 168) * (x1 - x0)) * box.w : x);
  const sy = (y: number) => (box ? (y0 + (y / 125) * (y1 - y0)) * box.h : y);
  const ink = (c: string) => (dark && c === '#111111' ? '#ffffff' : c);
  return (
    <View pointerEvents="none" onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
      {box ? (
        <Svg width={box.w} height={box.h}>
          {SPRINKLES.map(([x, y, r, c], i) => (
            <Rect key={i} x={sx(x) - 4.5} y={sy(y) - 1.5} width={9} height={3} rx={1.5} fill={ink(c)} transform={`rotate(${r} ${sx(x)} ${sy(y)})`} />
          ))}
          {DOTS.map(([x, y, c], i) => (
            <Circle key={`d${i}`} cx={sx(x)} cy={sy(y)} r={1.9} fill={ink(c)} />
          ))}
        </Svg>
      ) : null}
    </View>
  );
}
