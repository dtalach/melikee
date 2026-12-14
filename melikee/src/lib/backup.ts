/**
 * Email backups, from the app's side (see server/backup.ts): turn them on,
 * change how often, send one now, and restore from a backup file.
 */
import { apiBase } from './match';
import { syncVault } from './vault';

export type Freq = 'weekly' | 'monthly';
export type BackupStatus = { ready: boolean; email?: string; freq?: Freq; confirmed?: boolean; on?: boolean; last?: number; next?: number };

async function call<T>(body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api/backup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Couldn’t reach MeLikee. Check your connection.');
  }
  const json = (await res.json().catch(() => null)) as ({ ok: true } & T) | { ok: false; message: string } | null;
  if (!json) throw new Error(`MeLikee answered ${res.status}.`);
  if (!json.ok) throw new Error(json.message);
  return json;
}

export const backupStatus = (secret: string) => call<BackupStatus>({ action: 'status', secret });
export const setupBackup = (secret: string, email: string, freq: Freq) => call<BackupStatus>({ action: 'setup', secret, email, freq });
export const stopBackup = (secret: string) => call<BackupStatus>({ action: 'off', secret });
export const sendBackupNow = (secret: string) => call<BackupStatus>({ action: 'send', secret });

/** Bring back what's in a backup file and isn't here now. Saves anything waiting first, then brings the result in. */
export async function restoreBackup(secret: string, text: string): Promise<{ lists: number; items: number }> {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('That isn’t a MeLikee backup file.');
  }
  await syncVault();
  const r = await call<{ lists: number; items: number }>({ action: 'restore', secret, file });
  await syncVault();
  return r;
}
