import { Linking, ScrollView, View, Platform } from 'react-native';

import { daysUntil, label } from '@/lib/dates';
import { syncVault } from '@/lib/vault';
import { useApp, type AppState } from '@/store/useApp';
import { brand, palette } from '@/theme/tokens';
import { Gift, Shield } from '@/ui/icons';
import { Appear } from '@/ui/motion';
import { sizeParts } from '@/lib/sizes';
import { LEGAL } from '@/lib/links';
import { BackHeader, BetaTag, NavRow, SectionLabel, T, Tap, TextLink } from '@/ui/primitives';
import { useBirthdayCleanup } from './useBirthdayCleanup';

export function Settings() {
  const s = useApp((st) => st);
  const p = s.profile;
  const days = daysUntil(p.birthday);
  const parentName = p.parent?.name.split(' ')[0] ?? 'Parent';
  const archived = s.lists.filter((l) => l.archived);
  const cleanup = useBirthdayCleanup();
  const parentSub = p.parent?.on
    ? p.parent.approve
      ? `${parentName} approves new friends · never sees dibs or secrets`
      : `${parentName} sees shared lists · never dibs or secrets`
    : 'no parent connected';

  return (
    <Appear style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingTop: 14, paddingHorizontal: 18, paddingBottom: 110, gap: 11 }}>
        <BackHeader title="Settings" onBack={s.back} />
        <SectionLabel>OCCASIONS</SectionLabel>
        <NavRow
          onPress={() => s.openSheet({ type: 'bday' })}
          border={brand.pink66}
          left={<Gift size={16} strokeWidth={1.3} color={brand.pink} />}
          title={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <T size={13} w={700}>
                Birthday · {label(p.birthday)}
              </T>
              <View style={{ backgroundColor: brand.pink, paddingVertical: 2, paddingHorizontal: 7, borderRadius: 5, marginLeft: 4 }}>
                <T size={11} w={800} color={brand.white}>
                  {days} days
                </T>
              </View>
            </View>
          }
          sub="friends with your birthday list can see this"
          right={
            <T size={11.5} w={600} color={palette.vio}>
              Edit
            </T>
          }
        />
        <NavRow
          onPress={() => s.openSheet({ type: 'sizes' })}
          title="Your sizes"
          sub={sizeParts(p.sizes).join(' · ') || 'add them so gifters get the right fit'}
          right={
            <T size={11.5} w={600} color={palette.vio}>
              {p.sizes ? 'Edit' : 'Add'}
            </T>
          }
        />
        <NavRow onPress={() => s.openSheet({ type: 'parent' })} left={<Shield color={palette.vio} />} title={`Parent view · ${p.parent?.on ? parentName : 'off'}`} sub={parentSub} />
        {cleanup ? (
          <NavRow
            onPress={() => s.openSheet({ type: 'cleanup', listId: cleanup.id })}
            border={palette.lime66}
            title="Sort your birthday gifts"
            sub="what you got, and what you still want"
          />
        ) : null}

        <SectionLabel style={{ marginTop: 6 }}>PRIVACY &amp; ACCOUNT</SectionLabel>
        <NavRow onPress={() => s.openSheet({ type: 'notifSettings' })} title="Notifications" sub="friend requests · friends’ birthdays" />
        <NavRow onPress={() => s.openSheet({ type: 'privacy' })} title="Privacy defaults" sub={`new shinies go to ${s.lists.find((l) => l.id === s.lastList)?.name ?? 'My wants'} · ${s.lists.find((l) => l.id === 'w')?.vis === 'me' ? 'only you can see' : 'friends can see'}`} />
        <NavRow onPress={() => s.go({ name: 'trash' })} title="Recently deleted" sub="bring back shinies and lists you deleted" />
        {Platform.OS === 'web' ? <NavRow onPress={() => s.openSheet({ type: 'browsers' })} title="Chrome extension" sub="add from any shop in one click" /> : null}
        <NavRow onPress={() => s.openSheet({ type: 'handle' })} title="Account" sub={`@${p.handle}${s.phone?.last2 ? ` · phone ending in ${s.phone.last2}` : ''}${s.googleLinked ? ' · Google' : ''}`} />
        <NavRow
          onPress={() => {
            void syncVault();
            s.showToast(s.vaultState === 'off' ? 'Backup isn’t on for this server yet' : 'Backing up now');
          }}
          title="Backup"
          sub={backupLine(s.vaultState, s.vault.savedAt, !!s.phone)}
        />
        <NavRow onPress={() => s.openSheet({ type: 'backups' })} title="Email backups" sub="a copy of your lists in your inbox, weekly or monthly" />

        {archived.length ? (
          <>
            <SectionLabel style={{ marginTop: 6 }}>ARCHIVED LISTS</SectionLabel>
            {archived.map((l) => (
              <View key={l.id} style={{ backgroundColor: palette.card, borderWidth: 1, borderColor: palette.vio33, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center' }}>
                <T size={13} w={700} style={{ flex: 1 }}>
                  {l.name}
                </T>
                <Tap
                  onPress={() => {
                    s.updateList(l.id, { archived: false });
                    s.showToast(`${l.name} is back`);
                  }}
                >
                  <T size={12} w={700} color={palette.vio}>
                    Restore
                  </T>
                </Tap>
              </View>
            ))}
          </>
        ) : null}

        <View style={{ marginTop: 18, gap: 8, alignItems: 'flex-start' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <T size={13} w={500}>
              MeLikee
            </T>
            <BetaTag />
          </View>
          <T size={12} color={palette.muted} style={{ lineHeight: 18 }}>
            A free, non-commercial side project, still in beta. Things may change or break, so keep email backups on.
          </T>
          <View style={{ flexDirection: 'row', gap: 18 }}>
            <TextLink label="Privacy policy" color={palette.soft} size={12.5} onPress={() => void Linking.openURL(LEGAL.privacy)} />
            <TextLink label="Terms of service" color={palette.soft} size={12.5} onPress={() => void Linking.openURL(LEGAL.terms)} />
          </View>
        </View>
      </ScrollView>
    </Appear>
  );
}

/** The Backup row's line: is everything safe on the server, and if not, why. */
function backupLine(state: AppState['vaultState'], savedAt: number | null, signedIn: boolean) {
  if (!signedIn) return 'verify your phone to back up your lists';
  if (state === 'off') return 'not switched on for this server yet';
  if (state === 'offline') return 'waiting for a connection · safe on this phone meanwhile';
  if (state === 'saving' || !savedAt) return 'backing up…';
  const mins = Math.round((Date.now() - savedAt) / 60_000);
  const when = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : new Date(savedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `every list and shiny is saved to your account · ${when}`;
}
