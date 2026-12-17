import type { Request, Response } from 'express';
import { storage } from './storage.ts';
import { lldapService } from './lldap.ts';
import { revokeMemberSessions, startSession, subject } from './sessions.ts';

const editing = new Set<string>();
export async function memberProfile(req: Request, res: Response) {
  res.set('Cache-Control', 'no-store');
  const id = subject(req, 'member');
  const user = id && storage.getUsers().find((u) => u.id === id);
  if (!user || user.removalPending) {
    res.status(401).json({ error: 'Sign in again.' });
    return;
  }
  const { action, currentPassword } = req.body;
  const settings = storage.getSettings();
  if (
    action !== 'read' &&
    (user.id === 'admin' ||
      [
        lldapService.getCleanUsername(settings.lldap.adminUser),
        settings.bootstrapAdmin.username,
      ].some((n) => n.toLowerCase() === user.username.toLowerCase()))
  ) {
    res
      .status(403)
      .json({ error: 'Manage this service account in administration.' });
    return;
  }
  if (editing.has(user.id)) {
    res.status(409).json({ error: 'An account update is in progress.' });
    return;
  }
  editing.add(user.id);
  try {
    if (action === 'read') {
      const data = await lldapService.graphql(
        'query Profile($id: String!) { user(userId:$id) { email displayName firstName lastName avatar } }',
        { id: user.username },
        await lldapService.authenticate(),
      );
      if (!data?.user) throw new Error('Profile unavailable.');
      res.json({ profile: data.user });
      return;
    }
    if (
      typeof currentPassword !== 'string' ||
      !currentPassword ||
      currentPassword.length > 1024
    ) {
      res.status(400).json({ error: 'Enter your current password.' });
      return;
    }
    let token: string;
    try {
      token = await lldapService.loginToLldapHttp(
        user.username,
        currentPassword,
      );
    } catch (e) {
      if (!(e instanceof Error) || !e.message.includes('HTTP 401')) throw e;
      res
        .status(403)
        .json({ error: 'Your current password was not accepted.' });
      return;
    }
    if (action === 'password') {
      const { password } = req.body;
      if (
        typeof password !== 'string' ||
        password.length < 8 ||
        password.length > 256
      ) {
        res
          .status(400)
          .json({ error: 'Use a new password between 8 and 256 characters.' });
        return;
      }
      await lldapService.setMemberPassword(
        user.username,
        password,
        currentPassword,
      );
      revokeMemberSessions(user.id, user.username);
      startSession(req, res, 'member', user.id);
      res.json({ success: true });
      return;
    }
    if (action !== 'update') {
      res.status(400).json({ error: 'Unknown profile action.' });
      return;
    }
    const { firstName, lastName, avatar } = req.body;
    const email = String(req.body.email || '')
      .trim()
      .toLowerCase();
    const displayName = String(req.body.displayName || '').trim();
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      !displayName ||
      [displayName, firstName, lastName].some(
        (n) => typeof n !== 'string' || n.length > 128,
      )
    ) {
      res.status(400).json({
        error:
          'Enter a valid email and display name. Names can contain up to 128 characters.',
      });
      return;
    }
    if (
      avatar !== undefined &&
      (typeof avatar !== 'string' ||
        avatar.length > 1400000 ||
        (avatar && !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(avatar)))
    ) {
      res.status(400).json({ error: 'Choose a JPEG image up to 1 MB.' });
      return;
    }
    const other = storage.getUser(email);
    if (
      (other && other.id !== id) ||
      storage.getSignups().some((s) => s.email === email)
    ) {
      res.status(409).json({ error: 'This email is already in use.' });
      return;
    }
    const data = await lldapService.graphql(
      'mutation SaveProfile($user: UpdateUserInput!) { updateUser(user:$user) { ok } }',
      {
        user: {
          id: user.username,
          email,
          displayName,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          ...(avatar === ''
            ? { removeAttributes: ['avatar'] }
            : avatar
              ? { avatar }
              : {}),
        },
      },
      token,
    );
    if (!data?.updateUser?.ok) throw new Error('Directory update unavailable.');
    const fresh = storage.getUsers().find((u) => u.id === id);
    if (!fresh || fresh.removalPending) throw new Error('Account unavailable.');
    const savedUser = storage.saveUser({ ...fresh, email, displayName });
    const saved = await lldapService.graphql(
      'query Profile($id: String!) { user(userId:$id) { email displayName firstName lastName avatar } }',
      { id: user.username },
      token,
    );
    if (!saved?.user) throw Error('Profile readback unavailable.');
    res.json({ user: savedUser, profile: saved.user });
  } catch {
    res.status(502).json({
      error:
        'The directory could not confirm the change. Check your details and try again.',
    });
  } finally {
    editing.delete(user.id);
  }
}
