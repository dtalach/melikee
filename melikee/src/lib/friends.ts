/**
 * Friends, app side: calls POST /api/friends. See src/lib/friendsContract.ts
 * and server/friends.ts.
 */
import type { ActionResponse, FriendsError, FriendsRequest, SearchResponse, SyncResponse } from './friendsContract';
import { apiBase } from './match';

type Body = FriendsRequest extends infer R ? (R extends { secret: string } ? Omit<R, 'secret'> : never) : never;

async function post<T extends { ok: true }>(secret: string, body: Body): Promise<T | FriendsError> {
  try {
    const res = await fetch(`${apiBase()}/api/friends`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, secret }) });
    const json = (await res.json().catch(() => null)) as T | FriendsError | null;
    return json ?? { ok: false, code: 'upstream', message: `Friends answered ${res.status}.` };
  } catch {
    return { ok: false, code: 'upstream', message: 'Couldn’t reach MeLikee. Check your connection.' };
  }
}

export const fetchSync = (secret: string) => post<SyncResponse>(secret, { action: 'sync' });
export const searchPeople = (secret: string, q: string) => post<Extract<SearchResponse, { ok: true }>>(secret, { action: 'search', q });
type Found = Extract<SearchResponse, { ok: true }>;
export const suggestPeople = (secret: string) => post<Found>(secret, { action: 'suggest' });
export const matchContacts = (secret: string, phones: string[]) => post<Found>(secret, { action: 'contacts', phones });
export const friendAction = (secret: string, body: Exclude<Body, { action: 'sync' } | { action: 'search' } | { action: 'suggest' } | { action: 'contacts' }>) => post<Extract<ActionResponse, { ok: true }>>(secret, body);

/** Contact Picker API: Chrome on Android only, for now. */
type PickedContact = { name?: string[]; tel?: string[] };
type ContactsManager = { select: (props: string[], opts: { multiple: boolean }) => Promise<PickedContact[]> };
export function contactPicker(): ContactsManager | null {
  const nav = typeof navigator === 'undefined' ? null : (navigator as Navigator & { contacts?: ContactsManager });
  return nav?.contacts && typeof window !== 'undefined' && 'ContactsManager' in window ? nav.contacts : null;
}

/** Let the person pick contacts; returns each number with the contact's name. */
export async function pickContacts(): Promise<{ phones: string[]; names: string[] } | null> {
  const picker = contactPicker();
  if (!picker) return null;
  const picked = await picker.select(['name', 'tel'], { multiple: true });
  const phones: string[] = [];
  const names: string[] = [];
  for (const c of picked) {
    for (const t of c.tel ?? []) {
      phones.push(t);
      names.push(c.name?.[0] ?? '');
    }
  }
  return { phones: phones.slice(0, 1000), names: names.slice(0, 1000) };
}
