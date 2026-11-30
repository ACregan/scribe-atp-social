import { createHmac, timingSafeEqual } from 'node:crypto';

if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET environment variable is required');
}
if (process.env.SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters');
}

const SECRET = process.env.SESSION_SECRET;

export interface PendingData {
  action: 'recommend' | 'subscribe' | 'unsubscribe' | 'share';
  uri: string;
  origin: string;
  title: string;
  token?: string;
  canonicalUrl?: string;
  publication?: string;
  /** The OAuth state this sign-in was started with: the callback must
   * come back with it, so a sign-in finishes only in the browser that
   * started it. */
  state?: string;
}

function hmac(value: string): string {
  return createHmac('sha256', SECRET).update(value).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  try {
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

// Shared by /followers and /events — they previously compared the Authorization
// header with plain `!==`, which leaks timing information about how many
// leading bytes of the secret matched. Every other secret comparison in this
// service (session/pending signatures) already used timingSafeEqual; this
// closes the one inconsistency.
export function verifyBearerSecret(authHeader: string, secret: string | undefined): boolean {
  if (!secret) return false;
  return safeEqual(authHeader, `Bearer ${secret}`);
}

export function signSessionId(id: string): string {
  return `${id}.${hmac(id)}`;
}

export function verifySessionId(signed: string): string | null {
  const dot = signed.lastIndexOf('.');
  if (dot === -1) return null;
  const id = signed.slice(0, dot);
  if (!safeEqual(signed.slice(dot + 1), hmac(id))) return null;
  return id;
}

// The form token every confirm page carries and every write POST must send
// back. It is the HMAC of the reader's session id, which lives only in an
// HttpOnly cookie, so another website can neither read nor forge it. This,
// not the cookie alone, is what ties a write to a confirm page this service
// served.
export function formToken(sessionId: string): string {
  return hmac(`form:${sessionId}`);
}

export function verifyFormToken(token: string, sessionId: string): boolean {
  return token.length > 0 && safeEqual(token, formToken(sessionId));
}

export function encodePending(data: PendingData): string {
  const json = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${json}.${hmac(json)}`;
}

export function decodePending(encoded: string): PendingData | null {
  const dot = encoded.lastIndexOf('.');
  if (dot === -1) return null;
  const json = encoded.slice(0, dot);
  if (!safeEqual(encoded.slice(dot + 1), hmac(json))) return null;
  try {
    return JSON.parse(Buffer.from(json, 'base64url').toString()) as PendingData;
  } catch {
    return null;
  }
}
