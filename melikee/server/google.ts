/**
 * Sign in with Google, server side: check the ID token Google's button hands
 * the browser (an RS256 JWT) against Google's published keys, for our client
 * ID, unexpired. Only its `sub` (Google's stable account id) is used; no email
 * or name is kept.
 *
 * GOOGLE_CLIENT_ID (or EXPO_PUBLIC_GOOGLE_CLIENT_ID) switches it on.
 * Tests set MELIKEE_GOOGLE_JWKS to a JSON key set instead of fetching Google's.
 */
import { createPublicKey, verify as rsaVerify, type webcrypto } from 'node:crypto';

const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const SKEW_S = 60;

type Jwk = webcrypto.JsonWebKey & { kid?: string };
let cache: { at: number; keys: Jwk[] } | null = null;

export const googleClientId = () => process.env.GOOGLE_CLIENT_ID || process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '';
export const googleConfigured = () => !!googleClientId();

async function keys(fresh = false): Promise<Jwk[]> {
  if (process.env.MELIKEE_GOOGLE_JWKS) return (JSON.parse(process.env.MELIKEE_GOOGLE_JWKS) as { keys: Jwk[] }).keys;
  if (!fresh && cache && Date.now() - cache.at < 3_600_000) return cache.keys;
  const res = await fetch(CERTS);
  if (!res.ok) throw new Error(`google certs ${res.status}`);
  cache = { at: Date.now(), keys: ((await res.json()) as { keys: Jwk[] }).keys };
  return cache.keys;
}

const b64 = (s: string) => Buffer.from(s, 'base64url');

export type GoogleIdentity = { sub: string };

/** The Google account behind a credential, or null if it isn't a valid, current token for this app. */
export async function verifyGoogle(token: unknown): Promise<GoogleIdentity | null> {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let claims: { iss?: string; aud?: string; sub?: string; exp?: number; iat?: number };
  try {
    header = JSON.parse(b64(parts[0]).toString('utf8'));
    claims = JSON.parse(b64(parts[1]).toString('utf8'));
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;
  let jwk = (await keys()).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await keys(true)).find((k) => k.kid === header.kid); // Google rotated its keys
  if (!jwk) return null;
  const ok = rsaVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), b64(parts[2]));
  if (!ok) return null;
  const now = Date.now() / 1000;
  if (!claims.iss || !ISSUERS.includes(claims.iss)) return null;
  if (!googleClientId() || claims.aud !== googleClientId()) return null;
  if (typeof claims.exp !== 'number' || claims.exp < now - SKEW_S) return null;
  if (typeof claims.iat === 'number' && claims.iat > now + SKEW_S) return null;
  if (typeof claims.sub !== 'string' || !/^\d{1,40}$/.test(claims.sub)) return null;
  return { sub: claims.sub };
}
