import { Router, type Request, type Response } from 'express';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { storage } from './storage.ts';
import { startSession, subject, consumeSession } from './sessions.ts';
import { checkOwner, legacyRank, roleConfigSafe } from './legacy.ts';
import { syncEngine } from './syncEngine.ts';
import { envWithLegacy } from './legacyNames.mjs';

export const discordAuth = Router();
function oauthCredentials() {
  const config = storage.getSettings().discord;
  return {
    clientId: config.clientId?.trim() || process.env.DISCORD_CLIENT_ID?.trim() || '',
    clientSecret: config.clientSecret?.trim() || process.env.DISCORD_CLIENT_SECRET?.trim() || '',
  };
}
export function discordLinkingStatus() {
  const discord = storage.getSettings().discord;
  const {clientId,clientSecret} = oauthCredentials();
  let callbackUrl = '';
  try {
    const url = new URL('/api/discord/callback', process.env.APP_URL);
    if (['https:', 'http:'].includes(url.protocol)) callbackUrl = url.href;
  } catch { /* APP_URL has not been configured. */ }
  const problems: string[] = [];
  if (!discord.enabled) problems.push('Enable Discord integration.');
  if (!clientId) problems.push('Enter the OAuth client ID.');
  if (!clientSecret) problems.push('Enter the OAuth client secret.');
  if (!callbackUrl) problems.push('Set APP_URL to the address members use to visit LLDAP-Subscribe.');
  if (!roleConfigSafe()) problems.push('Choose channel roles separate from the legacy registration roles.');
  return {callbackUrl,clientId,hasClientSecret:Boolean(clientSecret),hasBotToken:Boolean(discord.botToken),problems};
}
export const discordAvailable = () => discordLinkingStatus().problems.length === 0;
function authorize(
  req: Request,
  res: Response,
  data: { member?: string; legacy?: string },
) {
  const {callbackUrl,problems,clientId} = discordLinkingStatus();
  if (problems.length) throw Error('Discord linking is unavailable.');
  const nonce = randomBytes(32).toString('hex');
  startSession(req, res, 'oauth', JSON.stringify({ ...data, nonce }));
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: clientId,
    scope: 'identify',
    response_type: 'code',
    redirect_uri: callbackUrl,
    state: nonce,
  }).toString();
  return url.href;
}
export function linkDiscord(req: Request, res: Response) {
  try {
    const member = subject(req, 'member');
    if (!member) throw Error('Sign in first.');
    res.json({ url: authorize(req, res, { member }) });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
}
discordAuth.get('/register', (req, res) => {
  try {
    const token = String(req.query.ticket || '');
    const [id, expiry, mac] = token.split('.');
    const secret = envWithLegacy('LLDAP_SUBSCRIBE_BOT_SECRET');
    if (
      !secret ||
      !/^\d{16,20}$/.test(id) ||
      !/^\d+$/.test(expiry) ||
      +expiry < Date.now() / 1000 ||
      +expiry > Date.now() / 1000 + 610 ||
      !/^[a-f0-9]{64}$/.test(mac) ||
      !timingSafeEqual(
        Buffer.from(mac),
        Buffer.from(
          createHmac('sha256', secret)
            .update(id + '.' + expiry)
            .digest('hex'),
        ),
      )
    )
      throw Error('Request a new /register link in Discord.');
    res
      .set('Referrer-Policy', 'no-referrer')
      .redirect(authorize(req, res, { legacy: id }));
  } catch (err) {
    res
      .status(400)
      .type('text')
      .send((err as Error).message);
  }
});
discordAuth.get('/callback', async (req, res) => {
  try {
    const state = JSON.parse(consumeSession(req, 'oauth') || '{}');
    if (
      !discordAvailable() ||
      !state.nonce ||
      req.query.state !== state.nonce ||
      typeof req.query.code !== 'string'
    )
      throw Error('Restart Discord verification.');
    const {clientId,clientSecret} = oauthCredentials();
    const token = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        redirect_uri: discordLinkingStatus().callbackUrl,
        code: req.query.code,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!token.ok) {
      const failure = await token.json().catch(() => ({}));
      const reason = failure?.error === 'invalid_client'
        ? 'The saved OAuth client ID or client secret was rejected. An administrator must check Discord settings.'
        : failure?.error === 'invalid_grant'
          ? 'Start a new Discord verification. The authorization code may be expired, already used, or associated with a different callback URL.'
          : failure?.error === 'redirect_uri_mismatch'
            ? 'An administrator must match APP_URL and the registered Discord OAuth callback URL.'
            : token.status === 429
              ? 'Discord is rate limiting requests. Wait before starting a new verification.'
              : 'Start a new verification. If it keeps failing, ask an administrator to check the saved OAuth credentials and callback URL.';
      // Do not log or echo provider response bodies: they can contain credentials or codes.
      const message = `Discord authorization failed (HTTP ${token.status}). ${reason}`;
      console.warn('[Discord] ' + message);
      throw Error(message);
    }
    const me = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: 'Bearer ' + (await token.json()).access_token },
      signal: AbortSignal.timeout(8000),
    });
    if (!me.ok) throw Error('Discord identity verification failed.');
    const identity = await me.json();
    if (!/^\d{16,20}$/.test(identity.id))
      throw Error('Invalid Discord identity.');
    if (state.member) {
      if (subject(req, 'member') !== state.member)
        throw Error('Sign in again to link Discord.');
      const user = storage.getUser(state.member);
      if (
        !user ||
        user.removalPending ||
        (user.legacyDiscordId && user.legacyDiscordId !== identity.id) ||
        (user.discordVerified && user.discordId !== identity.id)
      )
        throw Error(
          'This account is associated with another Discord identity.',
        );
      if (
        process.env.LEGACY_SUBSCRIBER_ROLE_ID ||
        process.env.LEGACY_LIFETIME_ROLE_ID
      )
        await checkOwner(identity.id, user.username);
      await syncEngine.linkDiscord(user.id, identity.id, identity.username);
      res.redirect('/');
      return;
    }
    if (identity.id !== state.legacy || !(await legacyRank(identity.id)))
      throw Error('Use the Discord account with the eligible membership role.');
    const pending = storage
      .getSignups()
      .find((s) => s.legacyDiscordId === identity.id);
    await checkOwner(identity.id, pending?.username);
    startSession(req, res, 'legacy', identity.id);
    res.redirect('/?legacy=register');
  } catch (err) {
    res
      .status(409)
      .type('text')
      .send((err as Error).message);
  }
});
