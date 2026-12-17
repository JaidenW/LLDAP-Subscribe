import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  cookieValue,
  legacySessionCookie,
  sessionCookie,
} from './legacyNames.mjs';

type Scope = 'member' | 'admin' | 'setup' | 'bootstrap' | 'oauth' | 'legacy';
const sessions = new Map<string, { subject: string; expires: number }>();
const ttl = 24 * 60 * 60 * 1000;

// Cookies are written under the generic name only; the legacy name is still
// read so sessions from before the rename survive, and it is cleared
// whenever a session starts or ends. See legacyNames.mjs.
function tokens(req: Request, scope: Scope) {
  const header = req.headers.cookie || '';
  return [
    cookieValue(header, [sessionCookie(scope)]),
    cookieValue(header, [legacySessionCookie(scope)]),
  ].filter((token): token is string => Boolean(token));
}

function forget(req: Request, scope: Scope) {
  for (const token of tokens(req, scope)) sessions.delete(scope + ':' + token);
}

export function subject(req: Request, scope: Scope) {
  for (const token of tokens(req, scope)) {
    const entry = sessions.get(scope + ':' + token);
    if (entry && entry.expires > Date.now()) return entry.subject;
  }
  return undefined;
}

export function startSession(
  req: Request,
  res: Response,
  scope: Scope,
  id: string,
) {
  forget(req, scope);
  for (const [token, entry] of sessions)
    if (entry.expires <= Date.now()) sessions.delete(token);
  const token = randomBytes(32).toString('hex');
  const duration = ['bootstrap', 'oauth', 'legacy'].includes(scope)
    ? 600000
    : ttl;
  sessions.set(scope + ':' + token, {
    subject: id,
    expires: Date.now() + duration,
  });
  res.clearCookie(legacySessionCookie(scope), { path: '/api' });
  res.cookie(sessionCookie(scope), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || process.env.APP_URL?.startsWith('https://'),
    maxAge: duration,
    path: '/api',
  });
}

export function endSession(req: Request, res: Response, scope: Scope) {
  forget(req, scope);
  res.clearCookie(sessionCookie(scope), { path: '/api' });
  res.clearCookie(legacySessionCookie(scope), { path: '/api' });
  res.sendStatus(204);
}

export function revokeMemberSessions(id: string, username?: string) {
  for (const [token, entry] of sessions) {
    if (
      (token.startsWith('member:') && entry.subject === id) ||
      (token.startsWith('admin:') && entry.subject === username?.toLowerCase())
    )
      sessions.delete(token);
  }
}

export function revokeScope(scope: Scope) {
  for (const token of sessions.keys())
    if (token.startsWith(scope + ':')) sessions.delete(token);
}

export function consumeSession(req: Request, scope: Scope) {
  const id = subject(req, scope);
  forget(req, scope);
  return id;
}
