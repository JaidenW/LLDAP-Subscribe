import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';

type Scope = 'member' | 'admin' | 'setup' | 'bootstrap' | 'oauth' | 'legacy';
const sessions = new Map<string, { subject: string; expires: number }>();
const ttl = 24 * 60 * 60 * 1000;

function key(req: Request, scope: Scope) {
  const prefix = 'slothflix_' + scope + '=';
  const cookie = (req.headers.cookie || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(prefix));
  return scope + ':' + (cookie?.slice(prefix.length) || '');
}

export function subject(req: Request, scope: Scope) {
  const entry = sessions.get(key(req, scope));
  return entry && entry.expires > Date.now() ? entry.subject : undefined;
}

export function startSession(
  req: Request,
  res: Response,
  scope: Scope,
  id: string,
) {
  sessions.delete(key(req, scope));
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
  res.cookie('slothflix_' + scope, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || process.env.APP_URL?.startsWith('https://'),
    maxAge: duration,
    path: '/api',
  });
}

export function endSession(req: Request, res: Response, scope: Scope) {
  sessions.delete(key(req, scope));
  res.clearCookie('slothflix_' + scope, { path: '/api' });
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
  sessions.delete(key(req, scope));
  return id;
}
