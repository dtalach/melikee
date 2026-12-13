/**
 * After an add: "In <list> ✓" with Undo and View, and a bar that drains
 * over six seconds. A camera save shows it on that list's page. The add already happened — this is just
 * the receipt.
 */
import { View } from 'react-native';

import { FILING_SECONDS, listById, useApp } from '@/store/useApp';
import { palette } from '@/theme/tokens';
import { useWide } from '@/ui/layout';
import { Appear, Drain } from '@/ui/motion';
import { PhotoBox, T, Tap } from '@/ui/primitives';

export function FilingTray({ onCamera }: { onCamera: boolean }) {
  const filing = useApp((s) => s.filing);
  const item = useApp((s) => (s.filing ? s.items.find((i) => i.id === s.filing!.itemId) : undefined));
  const list = useApp((s) => (item ? listById(s, item.list) : undefined));
  const undo = useApp((s) => s.undoFiling);
  const end = useApp((s) => s.endFiling);
  const go = useApp((s) => s.go);
  const wide = useWide();

  if (!filing || !item || !list) return null;

  return (
    <Appear key={filing.key} style={{ position: 'absolute', left: 14, right: 14, bottom: onCamera ? 214 : wide ? 28 : 104, zIndex: 6 }}>
      <View
        style={{
          backgroundColor: palette.card,
          borderWidth: 1,
          borderColor: palette.vio33,
          borderRadius: 10,
          paddingVertical: 10,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          overflow: 'hidden',
          boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
        }}
      >
        <PhotoBox uri={item.image} fallback={item.photo} label="" style={{ width: 40, height: 40, borderRadius: 10 }} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T size={13} w={700} numberOfLines={1}>
            In {list.name} ✓
          </T>
          <T size={11} color={palette.muted} numberOfLines={1}>
            {item.name} · {item.price}
          </T>
        </View>
        <Tap onPress={undo} style={{ paddingVertical: 6, paddingHorizontal: 4 }}>
          <T size={12.5} w={700} color={palette.vio}>
            Undo
          </T>
        </Tap>
        <Tap
          onPress={() => {
            end();
            go({ name: 'item', id: item.id });
          }}
          style={{ backgroundColor: palette.chip, borderWidth: 1, borderColor: palette.vio44, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999 }}
        >
          <T size={12} w={700}>
            View
          </T>
        </Tap>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          <Drain key={filing.key} seconds={FILING_SECONDS} color={palette.vio} />
        </View>
      </View>
    </Appear>
  );
}
