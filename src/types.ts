export interface UserAccount {
  id: string;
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
  trialClaimedAt?: string;
  trialEndsAt?: string;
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
  currentPeriodEnd?: string;
  inLdapGroup: boolean;
  hasDiscordRole: boolean;
  createdAt: string;
  updatedAt: string;
}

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
  directMode: boolean;
  freeTrialEnabled?: boolean;
  freeTrialDays?: number;
  freeTrialCardRequiredUpfront?: boolean;
}

export interface SystemSettings {
  memberApps?: import("./memberApps").MemberAppsConfig;
  memberAppLibrary?: import("./memberApps").MemberAppLibraryAdminConfig;
  stripeStatus?: {
    hasSecretKey: boolean;
    hasWebhookSecret: boolean;
  };
  branding?: import("./branding").Branding;
  discordLinking?: {
    callbackUrl: string;
    clientId: string;
    hasClientSecret: boolean;
    hasBotToken: boolean;
    problems: string[];
  };
  lldap: LLDAPConfig;
  discord: DiscordConfig;
  stripe: StripeConfig;
  bootstrapAdmin: {
    username: string;
    completed?: boolean;
    passwordHash: string;
    hasRecoveryPassword?: boolean;
  };
}

export interface AuditLog {
  id: string;
  timestamp: string;
  action: 'PROMOTION' | 'DEMOTION' | 'REGISTER' | 'DISCORD_LINK' | 'PASSWORD_RESET' | 'SYNC' | 'CONFIG_UPDATE' | 'MANUAL_EDIT' | 'BULK_EDIT' | 'TRIAL';
  username: string;
  details: string;
  success: boolean;
}

export interface AdminStats {
  totalUsers: number;
  activeSubscribers: number;
  lifetimeSubscribers: number;
  discordLinkedCount: number;
  estimatedMonthlyRevenue: number;
  lldapStatus: {
    connected: boolean;
    serverUrl?: string;
    endpointTested?: string;
    error?: string;
    userCount?: number;
    isPrivateLan?: boolean;
    isCloudEnvironment?: boolean;
    diagnosticAdvice?: string;
  };
  discordStatus: {
    connected: boolean;
    botName?: string;
    botId?: string;
    guildName?: string;
    error?: string;
  };
}

export interface PublicConfig {
  discordInviteUrl?: string;
  memberApps?: import("./memberApps").MemberAppsConfig | null;
  libraryStats?: { id: string; name: string; totalBytes: number; itemCount: number; estimated?: boolean }[];
  branding?: import("./branding").Branding;
  serviceUrl: string;
  monthlyPrice: number;
  quarterlyPrice: number;
  annualPrice: number;
  lifetimePrice: number;
  currency: string;
  directMode: boolean;
  freeTrialEnabled?: boolean;
  freeTrialDays?: number;
  freeTrialCardRequiredUpfront?: boolean;
  discordEnabled: boolean;
  discordOffered?: boolean;
}

export interface DiscordRole {
  id: string;
  name: string;
  color: number;
}
