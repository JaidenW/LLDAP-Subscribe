export interface LLDAPConfig {
  serverUrl: string;
  nativeUrl?: string;
  adminUser: string;
  adminPassword?: string;
  baseDn: string;
  subscribersGroupId: string;
  subscribersGroupName: string;
  lifetimeGroupId: string;
  lifetimeGroupName: string;
  adminGroupId: string;
  serviceName: string;
  serviceUrl: string;
}

export interface DiscordConfig {
  clientId?: string;
  clientSecret?: string;
  botToken: string;
  guildId: string;
  subscriberRoleId: string;
  lifetimeRoleId: string;
  enabled: boolean;
}

export interface StripeConfig {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  monthlyPrice: number;
  quarterlyPrice: number;
  annualPrice: number;
  lifetimePrice: number;
  currency: string;
  directMode: boolean; // Allows direct subscription without requiring external Stripe keys
}

export interface SystemSettings {
  memberApps: import("../src/memberApps.ts").MemberAppsConfig;
  branding?: import("../src/branding.ts").Branding;
  lldap: LLDAPConfig;
  discord: DiscordConfig;
  stripe: StripeConfig;
  bootstrapAdmin: {
    username: string;
    completed?: boolean;
    passwordHash: string;
  };
}

export interface UserAccount {
  id: string; // internal id or lldap username
  username: string;
  email: string;
  displayName: string;
  isAdmin?: boolean;
  groups?: string[];
  discordId?: string;
  discordUsername?: string;
  discordVerified?: boolean;
  discordRoles?: { id:string; name:string }[];
  discordRolesCheckedAt?: string;
  migrationPrice?: {minor:number;currency:string};
  legacyDiscordId?: string;
  legacyRoleManaged?: boolean;
  directoryUuid?: string;
  upgradeOrder?: string;
  migrationEnd?: string;
  managedAccess?: boolean;
  upgradeDiscordId?: string;
  pendingDiscount?: { id:string; percent:number; months:number };
  adjustmentId?: string;
  creditUntil?: string;
  subscriptionStatus: 'inactive' | 'active' | 'lifetime' | 'past_due';
  subscriptionPlan?: 'monthly' | 'quarterly' | 'annual' | 'lifetime' | 'none';
  pendingCheckoutId?: string;
  subscribedAt?: string;
  lastPaymentAt?: string;
  lastPaymentAmountMinor?: number;
  lastPaymentCurrency?: string;
  removalPending?: boolean;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  currentPeriodEnd?: string; // ISO date string
  inLdapGroup: boolean;
  hasDiscordRole: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  action: 'PROMOTION' | 'DEMOTION' | 'REGISTER' | 'DISCORD_LINK' | 'PASSWORD_RESET' | 'SYNC' | 'CONFIG_UPDATE' | 'MANUAL_EDIT' | 'BULK_EDIT';
  username: string;
  details: string;
  success: boolean;
}

export interface PendingSignup {
  id: string;
  email: string;
  plan: import('../src/plans.ts').Plan;
  amount: number;
  currency: string;
  secret: string;
  legacyDiscordId?: string;
  browserHash: string;
  created: number;
  checkoutId?: string;
  linkUsed?: boolean;
  mailIssued?: number;
  mailSent?: number;
  mailUsed?: boolean;
  username?: string;
  directoryUuid?: string;
}
