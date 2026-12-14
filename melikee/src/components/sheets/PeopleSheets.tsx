import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Linking, TextInput, View } from 'react-native';

import type { SearchResult } from '@/lib/friendsContract';
import { PersonRow, usePeopleActions, useSuggestions } from '@/components/PersonRow';
import { contactPicker, matchContacts, pickContacts, searchPeople } from '@/lib/friends';
import { profileLink } from '@/lib/links';
import { QrStub } from '@/screens/Friends';
import { WantButton } from '@/screens/Feed';
import { useApp } from '@/store/useApp';
import { brand, font, palette } from '@/theme/tokens';
import { Search } from '@/ui/icons';
import { AccentButton, ChipButton, PhotoBox, SectionLabel, SheetTitle, T, Tap, noOutline, TextLink } from '@/ui/primitives';

export function InviteSheet() {
  const s = useApp((st) => st);
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState(false);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [suggested, setSuggested] = useSuggestions();
  const [contacts, setContacts] = useState<SearchResult[] | null>(null);
  const [contactNames, setContactNames] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const found = usePeopleActions(setResults);
  const maybe = usePeopleActions(setSuggested);
  const mine = usePeopleActions(setContacts);
  const link = profileLink(s.profile.handle);
  const secret = s.ownerSecret;
  const needle = q.trim();
  const searching = needle.replace(/^@/, '').length >= 1;
  const canPick = contactPicker() !== null;

  // Search as you type, a moment after the last keystroke.
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      if (!searching) {
        setResults(null);
        return;
      }
      const r = await searchPeople(secret, needle);
      if (live) setResults(r.ok ? r.results : []);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [needle, searching, secret]);

  const fromContacts = async () => {
    try {
      const picked = await pickContacts();
      if (!picked || !picked.phones.length) return;
      setChecking(true);
      const r = await matchContacts(secret, picked.phones);
      if (!r.ok) s.showToast(r.message);
      else {
        setContactNames(picked.names);
        setContacts(r.results);
        if (!r.results.length) s.showToast('None of them are on MeLikee yet — send them your link');
      }
    } catch {
      // They closed the picker.
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <SheetTitle>Find your people</SheetTitle>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: palette.inset, borderWidth: 1, borderColor: palette.vio44, borderRadius: 999, paddingVertical: 10, paddingHorizontal: 15 }}>
        <Search size={15} color={palette.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Name, @handle or phone number"
          placeholderTextColor={palette.muted}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          accessibilityLabel="Search people"
          style={{ flex: 1, fontSize: 13, fontFamily: font[600], color: palette.text, padding: 0 , ...noOutline }}
        />
      </View>
      {searching ? (
        <View style={{ gap: 8 }}>
          {results && results.length === 0 ? (
            <T size={12} color={palette.muted} style={{ textAlign: 'center', padding: 4 }}>
              Nobody by that name yet — send them your link below.
            </T>
          ) : null}
          {(results ?? []).map((p) => (
            <PersonRow key={p.uid} p={p} busy={found.busy === p.uid} onAct={(x) => void found.act(x)} />
          ))}
        </View>
      ) : (
        <>
          <T size={12} color={palette.muted} style={{ textAlign: 'center', padding: 4, lineHeight: 18 }}>
            Type a first or last name, an @handle, or a whole phone number.
          </T>
          {contacts ? (
            <View style={{ gap: 8 }}>
              <SectionLabel>FROM YOUR CONTACTS</SectionLabel>
              {contacts.map((p) => (
                <PersonRow key={p.uid} p={p} contactName={p.contact !== undefined ? contactNames[p.contact] || undefined : undefined} busy={mine.busy === p.uid} onAct={(x) => void mine.act(x)} />
              ))}
            </View>
          ) : canPick ? (
            <Tap
              onPress={() => void fromContacts()}
              disabled={checking}
              accessibilityRole="button"
              style={{ backgroundColor: palette.inset, borderWidth: 1, borderColor: palette.vio44, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 12, opacity: checking ? 0.6 : 1 }}
            >
              <T size={12.5} w={700}>
                {checking ? 'Checking…' : 'Find friends from your contacts'}
              </T>
              <T size={11} color={palette.muted} style={{ marginTop: 2 }}>
                Pick who to check. Numbers are matched once, never saved.
              </T>
            </Tap>
          ) : null}
          {suggested?.length ? (
            <View style={{ gap: 8 }}>
              <SectionLabel>PEOPLE YOU MAY KNOW</SectionLabel>
              {suggested.map((p) => (
                <PersonRow key={p.uid} p={p} busy={maybe.busy === p.uid} onAct={(x) => void maybe.act(x)} onHide={maybe.hide} />
              ))}
            </View>
          ) : null}
        </>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: palette.vio33 }} />
        <SectionLabel>NOT ON MELIKEE YET?</SectionLabel>
        <View style={{ flex: 1, height: 1, backgroundColor: palette.vio33 }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'stretch' }}>
        <Tap
          onPress={() => {
            Clipboard.setStringAsync(link.url).catch(() => undefined);
            setCopied(true);
            s.showToast('Link copied — send it anywhere');
          }}
          style={{ flex: 1, backgroundColor: palette.inset, borderWidth: 1, borderColor: palette.lime66, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 12 }}
        >
          <SectionLabel>SEND YOUR LINK</SectionLabel>
          <T size={12} w={700} color={palette.limeText} style={{ marginTop: 2 }}>
            {link.display}
          </T>
          <T size={11} color={palette.muted} style={{ marginTop: 2 }}>
            {copied ? 'copied ✓' : 'tap to copy'}
          </T>
        </Tap>
        <View style={{ backgroundColor: palette.inset, borderWidth: 1, borderColor: palette.vio44, borderRadius: 10, padding: 9, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <QrStub />
          <T size={11} w={600} color={palette.muted}>
            or scan me
          </T>
        </View>
      </View>
      <T size={11} color={palette.muted} style={{ textAlign: 'center' }}>
        New friends see only lists you share. You approve everyone.
      </T>
    </>
  );
}

export function FeedItemSheet({ id }: { id: string }) {
  const f = useApp((s) => s.feed.find((x) => x.id === id));
  const who = useApp((s) => s.friends.find((p) => p.id === f?.friendId));
  const saveIdeaFor = useApp((s) => s.saveIdeaFor);
  const closeSheet = useApp((s) => s.closeSheet);
  const wantToo = useApp((s) => s.wantToo);
  const showToast = useApp((s) => s.showToast);
  if (!f) return null;
  return (
    <>
      <PhotoBox uri={f.image} style={{ height: 180, borderRadius: 10 }} />
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <T size={18} w={800} style={{ flex: 1 }}>
          {f.name}
        </T>
        <T size={18} w={800} color={palette.limeText}>
          {f.price}
        </T>
      </View>
      <T size={12} color={palette.muted} style={{ marginTop: -6 }}>
        {f.store} · on {who?.name ?? 'a friend'}’s {f.list}
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <WantButton big wanted={f.wanted} onPress={() => wantToo(f.id)} />
        <AccentButton label={`Open at ${f.store}`} flex onPress={() => (f.url ? void Linking.openURL(f.url) : showToast('No store link for this one'))} />
      </View>
      {who ? (
        <TextLink
          label={`Save to my ideas for ${who.name}`}
          color={palette.soft}
          style={{ alignSelf: 'center' }}
          onPress={() => {
            saveIdeaFor(who.id, { name: f.name, price: f.price, store: f.store, url: f.url, image: f.image });
            closeSheet();
          }}
        />
      ) : null}
    </>
  );
}

export function ConfirmSheet({ action, friendId }: { action: 'remove' | 'block'; friendId: string }) {
  const friend = useApp((s) => s.friends.find((f) => f.id === friendId));
  const removeFriend = useApp((s) => s.removeFriend);
  const blockFriend = useApp((s) => s.blockFriend);
  const close = useApp((s) => s.closeSheet);
  const showToast = useApp((s) => s.showToast);
  if (!friend) return null;
  const block = action === 'block';
  const name = friend.name;
  return (
    <>
      <T size={24} w={300} style={{ letterSpacing: -0.6 }}>
        {block ? `Block ${name}?` : `Remove ${name}?`}
      </T>
      <T size={12.5} color={palette.muted} style={{ lineHeight: 19, marginTop: -4 }}>
        {block ? `${name} won’t be able to find you, see your lists, or send requests. They won’t be told.` : `${name} stops seeing your lists. You can add each other again later. They won’t be told.`}
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <ChipButton label="Cancel" flex onPress={close} />
        <Tap
          onPress={() => {
            void (block ? blockFriend(friend.id) : removeFriend(friend.id));
            close();
            showToast(block ? `${name} blocked` : `${name} removed`);
          }}
          style={{ flex: 1, paddingVertical: 12, borderRadius: 999, backgroundColor: brand.pink, alignItems: 'center' }}
        >
          <T size={13.5} w={800} color={brand.white}>
            {block ? 'Block' : 'Remove'}
          </T>
        </Tap>
      </View>
    </>
  );
}
