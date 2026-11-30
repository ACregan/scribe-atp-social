import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { SESSION_COOKIE } from './config.js';
import { sessionStore } from './db.js';
import { verifySessionId, formToken } from './session.js';

// The session id from a correctly signed cookie, without touching the store.
export function getSessionId(c: Context): string | null {
  const cookieValue = getCookie(c, SESSION_COOKIE);
  return cookieValue ? verifySessionId(cookieValue) : null;
}

// The form token for the confirm page rendered in this request.
export function formTokenFor(c: Context): string {
  const sessionId = getSessionId(c);
  return sessionId ? formToken(sessionId) : '';
}

export async function getSessionDid(c: Context): Promise<string | null> {
  const cookieValue = getCookie(c, SESSION_COOKIE);
  if (!cookieValue) return null;
  const sessionId = verifySessionId(cookieValue);
  if (!sessionId) return null;
  const did = await sessionStore.get(sessionId);
  if (!did) return null;
  await sessionStore.touch(sessionId);
  return did;
}

export function getClientIp(c: Context): string {
  return c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
}
