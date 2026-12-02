import { readFile } from 'node:fs/promises';
import { renderShareHead, shareImage } from './server/sharePreview.ts';
import {validateBranding} from './server/branding.ts';
import { parseMemberApps, publicMemberApps } from './server/memberApps.ts';
import {adjustmentRouter} from './server/adjustments.ts';
import {discordAuth,discordAvailable,linkDiscord} from './server/discordAuth.ts';
import { adminAccess, safeSettings } from './server/adminAccess.ts';
import 'dotenv/config';
import { signupRouter, notifyPaidSignup } from './server/signup.ts';
import { memberProfile } from './server/profile.ts';
import { randomUUID } from 'node:crypto';
import { removeMember } from './server/memberRemoval.ts';
import { startSession, endSession, subject, revokeMemberSessions } from './server/sessions.ts';
import { plans } from './src/plans.ts';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { storage } from './server/storage.ts';
import { lldapService } from './server/lldap.ts';
import { discordService } from './server/discord.ts';
import { syncEngine } from './server/syncEngine.ts';
import { stripeService } from './server/stripe.ts';
import type { UserAccount } from './server/types.ts';



const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function createApp() {
  const app = express();


  app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/branding/share/:kind.png', async (req, res) => {
    if (!['logo', 'icon'].includes(req.params.kind)) { res.sendStatus(404); return; }
    const image = await shareImage(storage.getSettings().branding, req.params.kind as 'logo' | 'icon');
    if (!image) { res.sendStatus(404); return; }
    res.set('Cache-Control', 'public, max-age=300').type('png').send(image.bytes);
  });

  // --- Public Config ---
  app.get('/api/public-config', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const settings = storage.getSettings();
    res.json({
      branding: settings.branding,
      discordInviteUrl: settings.memberApps.discordInviteUrl,
      memberApps: subject(req, 'member') ? publicMemberApps(settings.memberApps) : null,
      serviceUrl: subject(req, 'member') ? settings.lldap.serviceUrl : '',
      monthlyPrice: settings.stripe.monthlyPrice,
      quarterlyPrice: settings.stripe.quarterlyPrice,
      annualPrice: settings.stripe.annualPrice,
      lifetimePrice: settings.stripe.lifetimePrice,
      currency: settings.stripe.currency,
      directMode: settings.stripe.directMode,
      discordEnabled: discordAvailable(),
      discordOffered: Boolean(settings.discord.enabled || (settings.discord.guildId && settings.discord.botToken)),
    });
  });

  // --- Health Check ---
  app.get('/api/health', async (_req, res) => {
    res.json({status:'ok'});
  });

  // ==========================================
  // USER PORTAL ENDPOINTS
  // ==========================================

  app.use('/api/discord',discordAuth);
  app.use('/api/signup', signupRouter);
  app.post('/api/user/register', (_req, res) => res.status(402).json({error:'Choose a plan and pay before setting up your account.'}));
  app.post('/api/admin/register', async (req, res) => {
    if (!subject(req, 'admin')) {
      res.status(401).json({ error: 'Sign in to administration.' });
      return;
    }
    try {
      const { username, email, displayName } = req.body;
      if (!username || !email) {
        res.status(400).json({ error: 'Username and email are required' });
        return;
      }

      const cleanUsername = username.trim().toLowerCase();
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(cleanUsername) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({error:'Enter a valid username and email address.'});
        return;
      }

      // Check existing local
      const existing = storage.getUser(cleanUsername) || storage.getUser(cleanEmail) || storage.isProvisioning(cleanUsername);
      if (existing) {
        res.status(409).json({ error: 'An account with that username or email already exists.' });
        return;
      }

      try {
        await lldapService.createUser(cleanUsername, cleanEmail, displayName || cleanUsername);
      } catch (err) {
        let reason = err instanceof Error ? err.message : 'Unknown directory error';
        const secret = storage.getSettings().lldap.adminPassword;
        if (secret) reason = reason.replaceAll(secret, '[redacted]');
        reason = reason.replace(/Bearer\s+[^\s"]+|eyJ[\w-]+\.[\w-]+\.[\w-]+/gi, '[redacted]')
          .replace(/[\r\n]+/g, ' ').slice(0, 500);
        storage.addAuditLog('REGISTER', cleanUsername, `Directory signup failed. ${reason}`, false);
        if (/already exists|already in use|unique constraint|duplicate (key|entry)/i.test(reason)) {
          res.status(409).json({ error: 'That username or email is already registered. Sign in or reset your password.' });
        } else {
          res.status(503).json({ error: 'Signup could not be completed. Please contact support if this continues.' });
        }
        return;
      }

      const newUser: UserAccount = {
        id: `usr_${randomUUID()}`,
        username: cleanUsername,
        email: cleanEmail,
        displayName: displayName?.trim() || cleanUsername,
        isAdmin: false,
        groups: [],
        subscriptionStatus: 'inactive',
        subscriptionPlan: 'none',
        inLdapGroup: false,
        hasDiscordRole: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      storage.saveUser(newUser);
      storage.addAuditLog(
        'REGISTER',
        cleanUsername,
        `Administrator created member. LLDAP directory account created.`,
        true
      );

      res.status(201).json({ user: newUser });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Registration failed' });
    }
  });

  // Login: Fully LLDAP integrated + fallback bootstrap admin
  app.post('/api/user/login', async (req, res) => {
    const { usernameOrEmail, password } = req.body || {};
    if (typeof usernameOrEmail !== 'string' || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Username or email is required' });
      return;
    }

    const cleanInput = usernameOrEmail.trim();
    // 2. Authenticate directly via LLDAP GraphQL API if password is provided
    if (password) {
      try {
        const lldapAuthUser = await lldapService.verifyUserCredentials(storage.getUser(cleanInput)?.username || cleanInput, password);
        if (lldapAuthUser) {
          startSession(req, res, 'member', lldapAuthUser.id);
          res.json({ user: lldapAuthUser, method: 'lldap' });
          return;
        }
      } catch (err: any) {
        console.warn('[LLDAP Login] verification error:', err.message);
      }
    }

    res.status(401).json({
      error: 'Invalid sign-in details.',
    });
  });

  app.post('/api/user/logout', (req, res) => endSession(req, res, 'member'));
  app.use('/api/user', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/request-reset-password') return next();
    const id = req.method === 'GET' ? decodeURIComponent(req.path.slice(1)) : req.body?.userId;
    if (!id || subject(req, 'member') !== id || storage.getUser(id)?.removalPending) {
      res.status(401).json({ error: 'Sign in to access your account.' });
      return;
    }
    next();
  });

  app.post('/api/user/profile', memberProfile);

  // Get user profile
  app.get('/api/user/:id', (req, res) => {
    const user = storage.getUser(req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ user });
  });

  // Subscribe (Stripe Checkout or Direct Pay)
  app.post('/api/user/subscribe', async (req, res) => {
    try {
      const { userId, plan = 'monthly' } = req.body;
      if (!plans.some(p => p.id === plan)) {
        res.status(400).json({ error: 'Choose a valid billing cycle.' });
        return;
      }
      const appUrl = process.env.APP_URL || (req.protocol + '://' + req.get('host'));
      const checkout = await stripeService.createCheckoutSession(userId, plan, appUrl);
      const user = storage.getUser(userId);
      res.json({ ...checkout, user });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to initialize subscription' });
    }
  });

  app.post('/api/user/billing-details', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await stripeService.billingDetails(req.body.userId)); }
    catch { res.status(503).json({error:'Billing details are unavailable. Please try again.'}); }
  });

  app.post('/api/user/change-plan', async (req, res) => {
    const {userId, plan, amount, currency} = req.body;
    if (!plans.some(p => p.id === plan)) {
      res.status(400).json({error:'Choose a valid billing cycle.'}); return;
    }
    try {
      const url = process.env.APP_URL || (req.protocol + '://' + req.get('host'));
      res.json(await stripeService.changePlan(userId, plan, url, amount, currency));
    } catch (error) {
      res.status(409).json({error:error instanceof Error ? error.message : 'Could not change billing cycle.'});
    }
  });

  // Cancel subscription (demotion)
  app.post('/api/user/cancel-subscription', async (req, res) => {
    try {
      const { userId } = req.body;
      const user = await stripeService.cancelSubscription(userId);
      res.json({ user });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to cancel subscription' });
    }
  });

  // Link Discord account
  app.post('/api/user/link-discord',linkDiscord);
  app.post('/api/user/unlink-discord', async (req, res) => {
    try {
      const { userId } = req.body;
      const user = await syncEngine.unlinkDiscord(userId);
      res.json({ user });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to unlink Discord' });
    }
  });

  // Trigger password reset via LLDAP
  app.post('/api/user/request-reset-password', async (req, res) => {
    try {
      const { usernameOrEmail } = req.body;
      if (!usernameOrEmail) {
        res.status(400).json({ error: 'Username or email required' });
        return;
      }

      const user = storage.getUser(usernameOrEmail.trim());
      const username = user ? user.username : usernameOrEmail.trim();

      const result = await lldapService.requestPasswordReset(username);
      storage.addAuditLog('PASSWORD_RESET', username, 'Password reset email triggered.', true);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to dispatch reset request' });
    }
  });

  // ==========================================
  // ADMIN PANEL ENDPOINTS
  // ==========================================

  app.use('/api/admin', adminAccess);
  app.post('/api/admin/logout', (req, res) => endSession(req, res, 'admin'));
  app.use('/api/admin', (req, res, next) => {
    if (!subject(req, 'admin')) {
      res.status(401).json({ error: 'Sign in to administration.' });
      return;
    }
    next();
  });

  app.use('/api/admin/adjustments',adjustmentRouter);
  // Admin stats
  app.get('/api/admin/stats', async (_req, res) => {
    const users = storage.getUsers();
    const settings = storage.getSettings();

    const activeCount = users.filter((u) => u.subscriptionStatus === 'active').length;
    const lifetimeCount = users.filter((u) => u.subscriptionStatus === 'lifetime').length;
    const discordLinkedCount = users.filter((u) => !!u.discordId).length;
    const estimatedMonthlyRevenue = Number(users.reduce((sum, user) => {
      if (user.subscriptionStatus !== 'active') return sum;
      const cycle = plans.find(p => p.id === user.subscriptionPlan) || plans[0];
      return sum + settings.stripe[`${cycle.id}Price`] / cycle.months;
    }, 0).toFixed(2));

    const [lldapStatus, discordStatus] = await Promise.all([
      lldapService.testConnection().catch((e) => ({
        connected: false,
        serverUrl: settings.lldap.serverUrl,
        error: e.message,
      })),
      discordService.testConnection().catch((e) => ({
        connected: false,
        error: e.message,
      })),
    ]);

    res.json({
      totalUsers: users.length,
      activeSubscribers: activeCount,
      lifetimeSubscribers: lifetimeCount,
      discordLinkedCount,
      estimatedMonthlyRevenue,
      lldapStatus,
      discordStatus,
    });
  });

  // Admin get users
  app.get('/api/admin/users', (_req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ users: storage.getUsers() });
  });

  // Admin manual promote
  app.post('/api/admin/users/promote', async (req, res) => {
    try {
      const { userId, plan = 'monthly' } = req.body;
      const user = await syncEngine.promoteUser(userId, plan, 'Admin Dashboard');
      res.json({ user });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Admin manual demote
  app.post('/api/admin/users/demote', async (req, res) => {
    try {
      const { userId, reason } = req.body;
      const user = await syncEngine.demoteUser(userId, reason || 'Manual Admin Demotion');
      res.json({ user });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Admin manual member update (ranks, groups, discord, expiration)
  app.post('/api/admin/users/update', async (req, res) => {
    try {
      const { userId, updates } = req.body;
      if (!userId || !updates) {
        res.status(400).json({ error: 'userId and updates required' });
        return;
      }
      const editable = ['email', 'displayName', 'subscriptionStatus', 'subscriptionPlan', 'inLdapGroup', 'hasDiscordRole', 'discordId', 'isAdmin', 'currentPeriodEnd'];
      if (Object.keys(updates).some(key => !editable.includes(key))) {
        res.status(400).json({error:'This profile field cannot be edited.'});
        return;
      }
      const user = await syncEngine.updateUserManual(userId, updates);
      res.json({ user });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/admin/users/:id/password', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const user = storage.getUsers().find(u => u.id === req.params.id);
    if (!user || user.removalPending) {
      res.status(404).json({error:'Member unavailable.'}); return;
    }
    const settings = storage.getSettings();
    if (user.id === 'admin' || [settings.bootstrapAdmin.username, lldapService.getCleanUsername(settings.lldap.adminUser)].some(n => n.toLowerCase() === user.username.toLowerCase())) {
      res.status(409).json({error:'Manage this service credential in the directory or bootstrap settings.'}); return;
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
      res.status(400).json({error:'Use a password between 8 and 256 characters.'}); return;
    }
    try {
      await lldapService.setMemberPassword(user.username, password);
      revokeMemberSessions(user.id,user.username);
      storage.addAuditLog('PASSWORD_RESET', user.username, 'Administrator set a new directory password.', true);
      res.json({success:true});
    } catch {
      res.status(502).json({error:'The directory could not confirm the new password.'});
    }
  });

  app.delete('/api/admin/users/:id', async (req, res) => {
    try {
      await removeMember(req.params.id);
      res.json({success:true});
    } catch (error) {
      res.status(409).json({error:error instanceof Error ? error.message : 'Deletion failed.'});
    }
  });

  // Admin bulk action endpoint
  app.post('/api/admin/users/bulk-action', async (req, res) => {
    try {
      const { userIds, action, params } = req.body;
      if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
        res.status(400).json({ error: 'userIds array is required' });
        return;
      }
      if (!action) {
        res.status(400).json({ error: 'action is required' });
        return;
      }

      if (action === 'delete') {
        const errors: string[] = [];
        const ids = [...new Set<string>(userIds)];
        for (const id of ids) {
          try { await removeMember(id); }
          catch (err) { errors.push(`${storage.getUser(id)?.username || id}: ${err instanceof Error ? err.message : 'Deletion failed'}`); }
        }
        const count = ids.length - errors.length;
        res.json({successCount:count, failedCount:errors.length, details:[`Deleted ${count} of ${ids.length} accounts.`, ...errors].join(' ')});
        return;
      }
      const result = await syncEngine.executeBulkAction(userIds, action, params);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Admin get settings (.env configuration)
  app.get('/api/admin/settings', (_req, res) => {
    res.json({ settings: safeSettings() });
  });

  // Admin update settings
  app.post('/api/admin/settings', (req, res) => {
    const prices = req.body?.stripe;
    if (prices && plans.some(({id}) => {
      const price = prices[`${id}Price`];
      return price !== undefined && (!Number.isFinite(price) || price <= 0);
    })) {
      res.status(400).json({error:'Each plan price must be greater than zero.'});
      return;
    }
    if (prices?.currency && !/^[A-Z]{3}$/.test(prices.currency)) {
      res.status(400).json({error:'Enter a three-letter currency code.'});
      return;
    }
    const { branding,lldap, discord, stripe } = req.body;
    let memberApps;
    if ('memberApps' in req.body) {
      try { memberApps = parseMemberApps(req.body.memberApps, storage.getSettings().memberApps); }
      catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid member app settings.' }); return; }
    }
    if(branding){const error=validateBranding(branding);if(error){res.status(400).json({error});return;}}
    for (const [section, keys] of [[lldap,['adminPassword']], [discord,['botToken','clientSecret']], [stripe,['secretKey','webhookSecret']]] as const)
      if (section) for (const key of keys) if (!section[key]) delete section[key];
    storage.updateSettings({ memberApps, branding,lldap, discord, stripe });
    storage.addAuditLog('CONFIG_UPDATE', 'admin', 'System configuration updated via Web Panel.', true);
    res.json({ settings: safeSettings() });
  });

  // Test LLDAP
  app.post('/api/admin/test-lldap', async (req, res) => {
    let overrideConfig;
    if (req.body && (req.body.serverUrl || req.body.adminUser)) {
      overrideConfig = {
        ...storage.getSettings().lldap,
        ...req.body,
      };
      overrideConfig.adminPassword ||= storage.getSettings().lldap.adminPassword;
    }
    const status = await lldapService.testConnection(overrideConfig);
    res.json(status);
  });

  // Sync / Import all users from LLDAP
  app.post('/api/admin/lldap/import', async (req, res) => {
    try {
      const result = await lldapService.syncAllUsersFromLdap(req.query.preview === '1');
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get all discovered groups in LLDAP
  app.get('/api/admin/lldap/groups', async (_req, res) => {
    try {
      const { groupsList } = await lldapService.getLdapGroupsMap();
      res.json({ groups: groupsList });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Test Stripe connection
  app.post('/api/admin/stripe/test', async (_req, res) => {
    const result = await stripeService.testConnection();
    res.json(result);
  });

  // Test Discord
  app.post('/api/admin/test-discord', async (_req, res) => {
    const status = await discordService.testConnection();
    res.json(status);
  });

  // Fetch Discord Guild Roles
  app.get('/api/admin/discord-roles', async (_req, res) => {
    const roles = await discordService.getGuildRoles();
    const guildId = storage.getSettings().discord.guildId;
    res.json({ guildId, roles: roles.filter(role => role.id !== guildId && !role.managed) });
  });

  // Sync now
  app.post('/api/admin/sync-now', async (_req, res) => {
    const result = await syncEngine.reconcileAll();
    res.json(result);
  });

  // Audit logs
  app.get('/api/admin/logs', (_req, res) => {
    res.json({ logs: storage.getAuditLogs() });
  });

  // Stripe Webhook Endpoint
  app.post('/api/stripe/webhook', async (req, res) => {
    const sig = req.headers['stripe-signature'] as string;
    try {
      const result = await stripeService.handleWebhook(req.body, sig, notifyPaidSignup);
      res.json(result);
    } catch (err: any) {
      console.error('Stripe webhook error:', err.message);
      res.status(400).send(`Webhook Error: ${err.message}`);
    }
  });

  // --- Vite & Static Handling ---
  if (process.env.NODE_ENV === 'production') {
    let template: Promise<string>;
    const serveIndex: express.RequestHandler = async (req, res, next) => {
      try {
        template ||= readFile(path.resolve(__dirname, 'dist', 'index.html'), 'utf8');
        const html = await renderShareHead(await template, storage.getSettings().branding, req.protocol + '://' + req.get('host'));
        res.set('Cache-Control', 'no-store').type('html').send(html);
      } catch (error) { next(error); }
    };
    app.get(['/', '/index.html'], serveIndex);
    app.use(express.static(path.resolve(__dirname, 'dist'), { index: false }));
    app.get('*', serveIndex);
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        watch: {
          ignored: ['**/data/**', '**/lldap-discord-db.json', '**/*.json'],
        },
      },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      try {
        const template = await readFile(path.resolve(__dirname, 'index.html'), 'utf8');
        const html = await renderShareHead(template, storage.getSettings().branding, req.protocol + '://' + req.get('host'));
        res.set('Cache-Control', 'no-store').type('html').send(await vite.transformIndexHtml(req.originalUrl, html));
      } catch (error) { next(error); }
    });
  }

  return app;
}

async function startServer() {
  const app = await createApp();
  const PORT = Number(process.env.PORT) || 3000;
  // Periodic hourly sync check
  setInterval(() => {
    syncEngine.reconcileAll().catch((e) => console.error('Periodic sync error:', e));
  }, 1000 * 60 * 60);

  app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
    console.log(`[LLDAP-Subscribe] Server listening on http://${process.env.HOST || '0.0.0.0'}:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) startServer().catch((err) => {
  console.error('[LLDAP-Subscribe] Server failed to start:', err);
  process.exit(1);
});
