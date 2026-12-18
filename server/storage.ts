import { defaultBranding, normalizeColors } from '../src/branding.ts';
import { normalizeMemberApps } from '../src/memberApps.ts';
import type { PendingSignup } from './types.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SystemSettings, UserAccount, AuditLog } from './types.ts';
import { envWithLegacy } from './legacyNames.mjs';
import { normalizeTrialDays } from './trial.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.resolve(envWithLegacy('LLDAP_SUBSCRIBE_DATA_DIR') || path.resolve(__dirname, '../data'));
const DB_FILE = path.resolve(DATA_DIR, 'lldap-discord-db.json');

const DEFAULT_SETTINGS: SystemSettings = {
  branding: defaultBranding,
  memberApps: normalizeMemberApps(),
  memberAppLibrary: {},
  lldap: {
    serverUrl: process.env.LDAP_SERVER_URL || 'http://localhost:17170',
    adminUser: process.env.LDAP_BIND_DN || 'admin',
    adminPassword: process.env.LDAP_BIND_PASSWORD || '',
    baseDn: process.env.LDAP_BASE_DN || 'dc=example,dc=com',
    subscribersGroupId: process.env.SUBSCRIBERS_GROUP_ID || 'subscribers',
    subscribersGroupName: process.env.SUBSCRIBER_ROLE_NAME || 'subscribers',
    lifetimeGroupId: process.env.LIFETIME_GROUP_ID || 'lifetime',
    lifetimeGroupName: process.env.LIFETIME_ROLE_NAME || 'lifetime',
    adminGroupId: process.env.ADMIN_GROUP_ID || 'lldap_admin',
    serviceName: process.env.SERVICE_NAME || 'LLDAP-Subscribe',
    serviceUrl: process.env.LLDAP_LOGIN_URL || '',
  },
  discord: {
    botToken: process.env.DISCORD_BOT_TOKEN || '',
    guildId: process.env.DISCORD_GUILD_ID || '',
    subscriberRoleId: process.env.DISCORD_SUBSCRIBER_ROLE_ID || '',
    lifetimeRoleId: process.env.DISCORD_LIFETIME_ROLE_ID || '',
    enabled: Boolean(process.env.DISCORD_BOT_TOKEN),
  },
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
    monthlyPrice: 19.99,
    quarterlyPrice: 49.99,
    annualPrice: 159.99,
    lifetimePrice: 50.00,
    currency: 'USD',
    directMode: false,
    freeTrialEnabled: true,
    freeTrialDays: 2,
    freeTrialCardRequiredUpfront: true,
  },
  bootstrapAdmin: {
    username: 'admin',
    passwordHash: '',
  },
};

interface DatabaseSchema {
  upgradeOrders: Record<string,string>;
  signups: PendingSignup[];
  settings: SystemSettings;
  users: UserAccount[];
  logs: AuditLog[];
}

class StorageManager {
  private db: DatabaseSchema;
  private removed = new Map<string, { at: number; createdAt: string }>();

  public removedSince(username: string, start: number) {
    return (this.removed.get(username.toLowerCase())?.at ?? -1) >= start;
  }

  constructor() {
    this.ensureDataDir();
    this.db = this.load();
  }

  private ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  private load(): DatabaseSchema {
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          settings: {
            ...DEFAULT_SETTINGS,
            ...parsed.settings,
            branding: {...defaultBranding,...parsed.settings?.branding,colorMode: parsed.settings?.branding?.colorMode === 'advanced' ? 'advanced' : 'basic',colors: normalizeColors(parsed.settings?.branding?.colors)}, 
            memberApps: normalizeMemberApps(parsed.settings?.memberApps),
            memberAppLibrary: parsed.settings?.memberAppLibrary || {},
            lldap: {
              ...DEFAULT_SETTINGS.lldap,
              ...(parsed.settings?.lldap || {}),
            },
            discord: {
              ...DEFAULT_SETTINGS.discord,
              ...(parsed.settings?.discord || {}),
            },
            stripe: {
              ...DEFAULT_SETTINGS.stripe,
              ...(parsed.settings?.stripe || {}),
              // Settings saved before these fields existed (or holding
              // garbage) fall back to the trial defaults.
              freeTrialDays: normalizeTrialDays(
                parsed.settings?.stripe?.freeTrialDays,
              ),
              freeTrialCardRequiredUpfront:
                parsed.settings?.stripe?.freeTrialCardRequiredUpfront !==
                false,
            },
            bootstrapAdmin: {
              ...DEFAULT_SETTINGS.bootstrapAdmin,
              ...(parsed.settings?.bootstrapAdmin || {}),
            },
          },
          upgradeOrders: parsed.upgradeOrders || {},
          signups: parsed.signups || [],
          users: parsed.users || [],
          logs: parsed.logs || [],
        };
      } catch (err) {
        throw new Error(
          'Cannot read membership database. Restore it from backup.',
          { cause: err },
        );
      }
    }

    const initialDb: DatabaseSchema = {
      upgradeOrders: {},
      signups: [],
      settings: DEFAULT_SETTINGS,
      users: [],
      logs: [],
    };

    this.saveDirect(initialDb);
    return initialDb;
  }

  private saveDirect(data: DatabaseSchema) {
    try {
      this.ensureDataDir();
      fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(data, null, 2), {
        encoding: 'utf-8',
        mode: 0o600,
      });
      fs.renameSync(DB_FILE + '.tmp', DB_FILE);
    } catch (err) {
      console.error('Error saving database file:', err);
      throw new Error('Could not save the site database.');
    }
  }

  public getSettings(): SystemSettings {
    return this.db.settings;
  }

  public updateSettings(partial: Partial<SystemSettings>): SystemSettings {
    this.db.settings = {
      ...this.db.settings,
      ...partial,
      memberApps: partial.memberApps ? normalizeMemberApps(partial.memberApps) : this.db.settings.memberApps,
      branding: {...defaultBranding,...this.db.settings.branding,...partial.branding,colorMode: (partial.branding?.colorMode ?? this.db.settings.branding?.colorMode) === 'advanced' ? 'advanced' : 'basic',colors: normalizeColors({...this.db.settings.branding?.colors,...partial.branding?.colors})}, 
      lldap: { ...this.db.settings.lldap, ...(partial.lldap || {}) },
      discord: { ...this.db.settings.discord, ...(partial.discord || {}) },
      stripe: {
        ...this.db.settings.stripe,
        ...(partial.stripe || {}),
        freeTrialDays: normalizeTrialDays(
          partial.stripe?.freeTrialDays ??
            this.db.settings.stripe.freeTrialDays,
        ),
        freeTrialCardRequiredUpfront:
          (partial.stripe?.freeTrialCardRequiredUpfront ??
            this.db.settings.stripe.freeTrialCardRequiredUpfront) !== false,
      },
      bootstrapAdmin: {
        ...this.db.settings.bootstrapAdmin,
        ...(partial.bootstrapAdmin || {}),
      },
    };
    this.saveDirect(this.db);
    return this.db.settings;
  }

  public getSignups(): readonly PendingSignup[] {
    return this.db.signups;
  }

  public isProvisioning(username: string) {
    return this.db.signups.some((s) => s.username === username.toLowerCase());
  }

  public saveSignup(signup: PendingSignup) {
    const next = {
      ...this.db,
      signups: [...this.db.signups.filter((s) => s.id !== signup.id), signup],
    };
    this.saveDirect(next);
    this.db = next;
  }

  public removeSignup(id: string, member?: UserAccount) {
    if (member && (this.getUser(member.username) || this.getUser(member.email)))
      throw new Error('Member already exists.');
    const next = {
      ...this.db,
      signups: this.db.signups.filter((s) => s.id !== id),
      users: member ? [...this.db.users, member] : this.db.users,
    };
    this.saveDirect(next);
    this.db = next;
  }

  public setOrders(entries: Record<string, string>) {
    const next = {
      ...this.db,
      upgradeOrders: { ...this.db.upgradeOrders, ...entries },
    };
    const orders = Object.values(next.upgradeOrders).filter(Boolean);
    if (new Set(orders).size !== orders.length)
      throw Error('An order cannot belong to multiple Discord accounts.');
    this.saveDirect(next);
    this.db = next;
  }

  public getUsers(): UserAccount[] {
    for (const user of this.db.users) {
      const id =
        user.upgradeDiscordId ||
        user.legacyDiscordId ||
        (user.discordVerified && user.discordId);
      user.upgradeOrder = id
        ? this.db.upgradeOrders[id] || undefined
        : undefined;
      if (user.upgradeOrder && id) user.upgradeDiscordId = id;
    }
    return this.db.users;
  }

  public getUser(idOrUsernameOrEmail: string): UserAccount | undefined {
    const query = idOrUsernameOrEmail.toLowerCase();
    return this.getUsers().find(
      (u) =>
        u.id.toLowerCase() === query ||
        u.username.toLowerCase() === query ||
        u.email.toLowerCase() === query,
    );
  }

  public saveUser(user: UserAccount): UserAccount {
    if (
      this.removed.get(user.username.toLowerCase())?.createdAt ===
      user.createdAt
    )
      throw new Error('Member has been deleted.');
    const existingIndex = this.db.users.findIndex(
      (u) =>
        u.id === user.id ||
        u.username.toLowerCase() === user.username.toLowerCase(),
    );
    if (
      existingIndex >= 0 &&
      this.db.users[existingIndex].removalPending &&
      !user.removalPending
    ) {
      throw new Error('Member deletion is in progress.');
    }
    if (existingIndex >= 0) {
      this.db.users[existingIndex] = {
        ...this.db.users[existingIndex],
        ...user,
        updatedAt: new Date().toISOString(),
      };
    } else {
      this.db.users.push({
        ...user,
        createdAt: user.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    this.saveDirect(this.db);
    return user;
  }

  public deleteUser(id: string): boolean {
    const users = this.db.users.filter((u) => u.id !== id);
    if (users.length === this.db.users.length) return false;
    const next = { ...this.db, users };
    this.saveDirect(next);
    const removed = this.db.users.find((u) => u.id === id)!;
    this.removed.set(removed.username.toLowerCase(), {
      at: Date.now(),
      createdAt: removed.createdAt,
    });
    this.db = next;
    return true;
  }

  public getAuditLogs(): AuditLog[] {
    return [...this.db.logs].sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
  }

  public addAuditLog(
    action: AuditLog['action'],
    username: string,
    details: string,
    success = true,
  ): AuditLog {
    const log: AuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      action,
      username,
      details,
      success,
    };
    this.db.logs.unshift(log);
    if (this.db.logs.length > 500) {
      this.db.logs = this.db.logs.slice(0, 500);
    }
    this.saveDirect(this.db);
    return log;
  }
}

export const storage = new StorageManager();
