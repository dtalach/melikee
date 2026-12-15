/**
 * Wire contract for POST /api/vault: the account's own copy of everything it
 * keeps — every list (private ones too), every shiny, its photos and its
 * settings — so a lost or replaced phone loses nothing. Types only.
 *
 * Records merge one at a time, newest change wins (`at`, epoch ms). Deletes
 * are kept as tombstones so a device that was offline learns of them. Every
 * write gets the account's next revision number; a device asks for whatever
 * changed after the last revision it saw (`cursor`).
 */
import type { Item, NotifSettings, Profile, WishList } from '@/store/types';
import type { IdeaFeedback } from './ideas';

export type Rec<T> = {
  id: string;
  /** When this device made the change (epoch ms). */
  at: number;
  /** Deleted: `data` is absent. */
  del?: true;
  data?: T;
  /** It has a photo that didn't fit in this answer: ask for it with `photos`. */
  photoLater?: true;
};

/** A list, plus where it sits among the others. */
export type VaultList = WishList & { pos: number };

/** What's kept beyond lists and shinies. */
export type VaultSettings = {
  onboarded: boolean;
  profile: Profile;
  notifSettings: NotifSettings;
  lastList: string;
  cleanupYear: number | null;
  ideaFeedback: IdeaFeedback;
};

export type VaultRequest = {
  secret: string;
  /** The last revision this device has; 0 for everything. */
  cursor: number;
  lists?: Rec<VaultList>[];
  /** A shiny's photo (a small JPEG data URI) rides along on `data.photo`. */
  items?: Rec<Item>[];
  settings?: Rec<VaultSettings>;
  /** Photos to fetch, by shiny id (those that came back `photoLater`). */
  photos?: string[];
  /** Bring back deleted things: these shiny / list ids, and/or everything deleted at or after `since` (ms). */
  undelete?: { since?: number; items?: string[]; lists?: string[] };
  /** Also return Recently deleted (`trash`). */
  trash?: boolean;
};

/** A cheap "anything new?": just the account's current revision (POST /api/vault with `peek: true`). */
export type PeekRequest = { secret: string; peek: true };
export type PeekResponse = { ok: true; rev: number } | { ok: false; code: string; message: string };

export type VaultResponse =
  | {
      ok: true;
      /** The account's revision after this call: the next `cursor`. */
      rev: number;
      /** Nothing had ever been saved for this account before this call. */
      empty: boolean;
      /** Everything changed after `cursor`, merged (this call's own writes included). */
      lists: Rec<VaultList>[];
      items: Rec<Item>[];
      settings?: Rec<VaultSettings>;
      /** The photos asked for: shiny id → photo (missing: it has none any more). */
      photos?: Record<string, string>;
      /** With `undelete`: how many records came back. */
      undeleted?: number;
      /** With `trash`: deleted shinies and lists that can come back, newest first. */
      trash?: { kind: 'item' | 'list'; id: string; wasAt: number; data: Item | VaultList }[];
    }
  | { ok: false; code: 'not_configured' | 'signed_out' | 'bad_request' | 'too_big' | 'upstream'; message: string };
