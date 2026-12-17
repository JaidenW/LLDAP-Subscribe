import { discordLinkingStatus } from './discordAuth.ts';
import { adminMemberAppLibrary } from './memberApps.ts';
import type { LLDAPConfig } from './types.ts';
import { Router } from 'express';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, storage } from './storage.ts';
import { lldapService } from './lldap.ts';
import { subject, startSession, revokeScope } from './sessions.ts';
import { envWithLegacy } from './legacyNames.mjs';

const secretPath = path.join(DATA_DIR, 'setup-password');
const recoveryPath = path.join(DATA_DIR, 'recovery-token');
function encode(password: string) {
  const salt = randomBytes(16).toString('hex');
  return ['scrypt', salt, scryptSync(password, salt, 64).toString('hex')].join(
    '$',
  );
}
function matches(password: string, encoded: string) {
  const [method, salt, hash] = encoded.split('$');
  return (
    method === 'scrypt' &&
    hash?.length === 128 &&
    timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hash, 'hex'))
  );
}
function initialize() {
  const admin = storage.getSettings().bootstrapAdmin;
  if (admin.completed || admin.passwordHash.startsWith('scrypt$')) return;
  const fromFile = envWithLegacy('LLDAP_SUBSCRIBE_SETUP_PASSWORD_FILE');
  let password = fromFile
    ? readFileSync(fromFile, 'utf8').trimEnd()
    : envWithLegacy('LLDAP_SUBSCRIBE_SETUP_PASSWORD');
  if (!password && admin.passwordHash && admin.passwordHash !== 'admin123')
    password = admin.passwordHash;
  if (!password) {
    if (!existsSync(secretPath))
      writeFileSync(secretPath, randomBytes(24).toString('base64url'), {
        flag: 'wx',
        mode: 0o600,
      });
    password = readFileSync(secretPath, 'utf8');
  }
  storage.updateSettings({
    bootstrapAdmin: {
      username: admin.username,
      passwordHash: encode(password),
    },
  });
}
initialize();
export function safeSettings() {
  const { memberApps, memberAppLibrary, branding,lldap, discord, stripe, bootstrapAdmin } = storage.getSettings();
  return {
    memberApps,
    memberAppLibrary: adminMemberAppLibrary(memberAppLibrary),
    branding,
    lldap: { ...lldap, adminPassword: '' },
    discord: { ...discord, botToken: '', clientSecret: '' },
    discordLinking: discordLinkingStatus(),
    stripe: { ...stripe, secretKey: '', webhookSecret: '' },
    stripeStatus: {
      hasSecretKey: Boolean(stripe.secretKey),
      hasWebhookSecret: Boolean(stripe.webhookSecret),
    },
    bootstrapAdmin: {
      username: bootstrapAdmin.username,
      completed: bootstrapAdmin.completed,
      passwordHash: '',
      hasRecoveryPassword: Boolean(bootstrapAdmin.recoveryPasswordHash),
    },
  };
}
type Check = {
  label: string;
  status: 'passed' | 'failed' | 'skipped';
  message: string;
};

function connectionError(error: unknown, fallback: string) {
  const e = error as {
    code?: string | number;
    cause?: { code?: string };
    message?: string;
    name?: string;
  };
  const code = e.cause?.code || e.code;
  if (code === 'EACCES' || code === 'EPERM')
    return 'The LLDAP-Subscribe host was denied network access to this address.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return 'The LLDAP-Subscribe host could not resolve this hostname.';
  if (code === 'ECONNREFUSED')
    return 'Connection refused. Check the address and published port.';
  if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH')
    return 'The directory is unreachable from the LLDAP-Subscribe host.';
  if (
    code === 'ETIMEDOUT' ||
    /timeout|timed out/i.test(e.name + ' ' + e.message)
  )
    return 'Connection timed out. Check the port and network route from LLDAP-Subscribe.';
  if (/CERT|SELF_SIGNED|TLS/.test(String(code)))
    return 'The secure connection failed. Check the certificate and hostname.';
  if (code === 49)
    return 'LDAP rejected the bind. Check the administrator username, password and base DN.';
  if (code === 32 || e.message === 'Missing people base')
    return 'The administrator was not found under the specified base DN.';
  if (/HTTP 401|HTTP 403/.test(e.message || ''))
    return 'LLDAP rejected the sign-in. Check the administrator username and password.';
  return fallback;
}

async function adminChecks(config: LLDAPConfig): Promise<Check[]> {
  const id = lldapService.getCleanUsername(config.adminUser).toLowerCase();
  const group = config.adminGroupId.trim().toLowerCase();
  const web = 'Web API sign-in';
  const membership = 'Administrator group';
  let token: string;
  try {
    token = await lldapService.loginToLldapHttp(
      id,
      config.adminPassword!,
      config.serverUrl,
    );
  } catch (error) {
    return [
      {
        label: web,
        status: 'failed',
        message: connectionError(
          error,
          'Could not sign in through the web API. Check the web URL and HTTP port.',
        ),
      },
      {
        label: membership,
        status: 'skipped',
        message: 'Requires a successful web sign-in.',
      },
    ];
  }
  const checks: Check[] = [
    {
      label: web,
      status: 'passed',
      message: 'LLDAP accepted the administrator credentials.',
    },
  ];
  try {
    const result = await lldapService.graphql(
      'query AdminIdentity($id: String!) { user(userId: $id) { id groups { id displayName } } }',
      { id },
      token,
      lldapService.getNormalizedEndpoint(config.serverUrl),
    );
    if (
      result?.user?.id?.toLowerCase() !== id ||
      !Array.isArray(result.user.groups)
    )
      throw Error();
    const allowed = result.user.groups.some(
      (g: { id: string | number; displayName?: string }) =>
        String(g.id) === group || g.displayName?.toLowerCase() === group,
    );
    checks.push({
      label: membership,
      status: allowed ? 'passed' : 'failed',
      message: allowed
        ? `Membership in ${config.adminGroupId} confirmed.`
        : `This account is not a member of ${config.adminGroupId}. Check the group name or ID.`,
    });
  } catch (error) {
    checks.push({
      label: membership,
      status: 'failed',
      message: connectionError(
        error,
        'Signed in, but could not read this account’s groups from the GraphQL API.',
      ),
    });
  }
  return checks;
}

async function nativeCheck(config: LLDAPConfig): Promise<Check> {
  const label = 'LDAP bind and base DN';
  try {
    await lldapService.checkPasswordConnection(config);
    return {
      label,
      status: 'passed',
      message:
        'Bound to the password endpoint and found the administrator under the base DN.',
    };
  } catch (error) {
    return {
      label,
      status: 'failed',
      message: connectionError(
        error,
        'Could not bind and read the administrator. Check the LDAP URL, port and base DN.',
      ),
    };
  }
}

function setupConfig(body: any): LLDAPConfig {
  const config = { ...storage.getSettings().lldap };
  for (const key of [
    'serverUrl',
    'nativeUrl',
    'adminGroupId',
    'baseDn',
  ] as const)
    if (typeof body?.lldap?.[key] === 'string')
      config[key] = body.lldap[key].trim();
  if (
    typeof body?.username !== 'string' ||
    !body.username.trim() ||
    typeof body.password !== 'string' ||
    !body.password
  )
    throw Error('Enter the directory administrator username and password.');
  config.adminUser = body.username.trim();
  config.adminPassword = body.password;
  for (const [address, native] of [
    [config.serverUrl, false],
    [config.nativeUrl, true],
  ] as const) {
    if (native && !address) continue;
    let url: URL | undefined;
    try {
      url = new URL(address || '');
    } catch {}
    if (
      !url ||
      !(native ? ['ldap:', 'ldaps:'] : ['http:', 'https:']).includes(
        url.protocol,
      ) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error(
        native
          ? 'Enter an LDAP password URL starting with ldap:// or ldaps://.'
          : 'Enter a web/API URL starting with http:// or https://.',
      );
  }
  if (!config.baseDn || !config.adminGroupId)
    throw Error('Enter the base DN and administrator group.');
  return config;
}
// Set (or replace) the recovery password. It overrides the setup default:
// the generated setup credential and any outstanding one-use recovery token
// stop working. Only the scrypt hash is stored; plaintext is never kept.
export function setRecoveryPassword(password: unknown) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 256)
    throw Error('Use a recovery password between 8 and 256 characters.');
  const { bootstrapAdmin } = storage.getSettings();
  storage.updateSettings({
    bootstrapAdmin: {
      ...bootstrapAdmin,
      passwordHash: bootstrapAdmin.completed ? '' : bootstrapAdmin.passwordHash,
      recoveryPasswordHash: encode(password),
      recoveryPasswordSetAt: new Date().toISOString(),
    },
  });
  for (const file of [secretPath, recoveryPath])
    if (existsSync(file)) unlinkSync(file);
}
const attempts = new Map<string, { since: number; count: number }>();
export const adminAccess = Router();
adminAccess.get('/access', (_req, res) =>
  res.json({ setup: !storage.getSettings().bootstrapAdmin.completed }),
);
adminAccess.use(
  ['/login', '/setup/unlock', '/setup/test', '/setup/confirm'],
  (req, res, next) => {
    const now = Date.now();
    for (const [k, v] of attempts)
      if (now - v.since > 60000) attempts.delete(k);
    const key = req.ip || 'local';
    const v = attempts.get(key) || { since: now, count: 0 };
    attempts.set(key, v);
    if (++v.count > 15) {
      res.status(429).json({ error: 'Try again in a minute.' });
      return;
    }
    next();
  },
);
adminAccess.post('/setup/unlock', (req, res) => {
  const { bootstrapAdmin } = storage.getSettings();
  const pwd = req.body?.password;
  let ok = false;
  if (typeof pwd === 'string' && pwd.length > 0 && pwd.length <= 1024) {
    if (bootstrapAdmin.recoveryPasswordHash?.startsWith('scrypt$'))
      ok = matches(pwd, bootstrapAdmin.recoveryPasswordHash);
    else if (!bootstrapAdmin.completed && bootstrapAdmin.passwordHash.startsWith('scrypt$'))
      ok = matches(pwd, bootstrapAdmin.passwordHash);
    if (!ok && existsSync(recoveryPath)) {
      const value = JSON.parse(readFileSync(recoveryPath, 'utf8'));
      if (value.expires > Date.now() && matches(pwd, value.hash)) {
        unlinkSync(recoveryPath);
        ok = true;
      }
    }
  }
  if (!ok) {
    res.status(401).json({ error: 'Invalid setup credential.' });
    return;
  }
  startSession(req, res, 'bootstrap', randomBytes(16).toString('hex'));
  res.json({ lldap: safeSettings().lldap });
});
adminAccess.post(['/setup/test', '/setup/confirm'], async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const session = subject(req, 'bootstrap');
  if (!session) {
    res.status(401).json({ error: 'Unlock setup again.' });
    return;
  }
  let config: LLDAPConfig;
  try {
    config = setupConfig(req.body);
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
    return;
  }
  const testing = req.path === '/setup/test';
  const [checks, native] = await Promise.all([
    adminChecks(config),
    testing ? nativeCheck(config) : undefined,
  ]);
  if (subject(req, 'bootstrap') !== session) {
    res.status(401).json({ error: 'Setup expired. Unlock it again.' });
    return;
  }
  if (native) checks.push(native);
  const failure = checks.find((c) => c.status === 'failed');
  if (failure) {
    res.status(403).json({ error: failure.message, checks });
    return;
  }
  if (testing) {
    res.json({ ok: true, checks });
    return;
  }
  const id = lldapService.getCleanUsername(config.adminUser).toLowerCase();
  try {
    storage.updateSettings({
      lldap: config,
      bootstrapAdmin: { username: id, passwordHash: '', completed: true },
    });
    revokeScope('bootstrap');
    revokeScope('admin');
    for (const path of [secretPath, recoveryPath])
      if (existsSync(path)) unlinkSync(path);
    startSession(req, res, 'admin', id);
    storage.addAuditLog(
      'CONFIG_UPDATE',
      id,
      'Confirmed directory administrator and locked setup.',
    );
    res.json({ ok: true });
  } catch {
    res
      .status(500)
      .json({
        error:
          'Credentials verified, but LLDAP-Subscribe could not finish saving setup. Check the site data volume.',
      });
  }
});
adminAccess.post('/login', async (req, res) => {
  try {
    if (!storage.getSettings().bootstrapAdmin.completed) throw Error();
    const { username, password } = req.body || {};
    if (
      typeof username !== 'string' ||
      !username.trim() ||
      typeof password !== 'string' ||
      !password
    )
      throw Error();
    const checks = await adminChecks({
      ...storage.getSettings().lldap,
      adminUser: username,
      adminPassword: password,
    });
    if (checks.some((c) => c.status !== 'passed')) throw Error();
    const id = lldapService.getCleanUsername(username).toLowerCase();
    startSession(req, res, 'admin', id);
    res.json({ ok: true });
  } catch {
    res.status(401).json({ error: 'Directory administrator sign-in failed.' });
  }
});
