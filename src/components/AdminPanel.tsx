import './member-apps.css';
import { normalizeMemberApps } from '../memberApps';
import {BrandingSettings} from './BrandingSettings';
import { MemberAppsSettings } from './MemberAppsSettings';
import { LibraryScanToast, notifyLibraryScanStarted } from './LibraryScanToast';
import { MemberAdjustments } from './MemberAdjustments';
import { AdminAccess } from './AdminAccess';
import { MemberTable } from './MemberTable';
import { IntegrationBrandIcon } from './IntegrationBrandIcon';
import { MemberEditor } from './MemberEditor';
import React, { useState, useEffect } from 'react';
import {
  Users,
  CreditCard,
  Server,
  Radio,
  Lock,
  FileText,
  Activity,
  RefreshCw,
  Search,
  CheckCircle,
  AlertCircle,
  UserCheck,
  Mail,
  Trash2,
  Plus,
  Copy,
  Check,
  Edit,
  DollarSign,
  Shield,
  ExternalLink,
  Download,
  KeyRound,
  Save,
  HelpCircle,
  Wifi,
  Globe,
  Eye,
  EyeOff,
  CheckSquare,
  Square,
  MinusSquare,
  Layers,
  UserPlus,
  UserMinus
} from 'lucide-react';
import { UserAccount, SystemSettings, AuditLog, AdminStats, DiscordRole } from '../types';

interface AdminPanelProps {
  onRefreshData: () => Promise<void>;
  stats: AdminStats | null;
  branding?: import('../branding').Branding;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ onRefreshData, stats, branding }) => {
  const [authenticated, setAuthenticated] = useState<boolean>(() => {
    return sessionStorage.getItem('admin_auth') === 'true';
  });

  // Tabs
  const [adminTab, setAdminTab] = useState<'overview' | 'users' | 'stripe' | 'lldap' | 'discord' | 'bootstrap' | 'branding' | 'apps' | 'logs'>('overview');

  // Users state
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'lifetime' | 'inactive' | 'past_due' | 'admin'>('all');
  const [userLoading, setUserLoading] = useState(false);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  // Add User Modal
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPlan, setNewPlan] = useState<NonNullable<UserAccount['subscriptionPlan']>>('monthly');

  // Settings State (.env replacement)
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // Stripe Test state
  const [stripeTestResult, setStripeTestResult] = useState<{ connected: boolean; mode?: string; balance?: string; error?: string } | null>(null);
  const [isTestingStripe, setIsTestingStripe] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // LLDAP Test & Import state
  const [showLldapPassword, setShowLldapPassword] = useState(false);
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryConfirm, setRecoveryConfirm] = useState('');
  const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [copiedRecoverCommand, setCopiedRecoverCommand] = useState(false);
  const [lldapTestResult, setLldapTestResult] = useState<{
    connected: boolean;
    protocol?: 'ldap' | 'http';
    userCount?: number;
    groupCount?: number;
    groupsFound?: string[];
    bindDnUsed?: string;
    error?: string;
    endpointTested?: string;
    isPrivateLan?: boolean;
    isCloudEnvironment?: boolean;
    diagnosticAdvice?: string;
  } | null>(null);
  const [isTestingLldap, setIsTestingLldap] = useState(false);
  const [isImportingLldap, setIsImportingLldap] = useState(false);
  const [discoveredGroups, setDiscoveredGroups] = useState<Array<{ cn: string; memberCount: number; members: string[] }>>([]);
  const [isLoadingGroups, setIsLoadingGroups] = useState(false);

  // Discord Test state
  const [discordTestResult, setDiscordTestResult] = useState<{ connected: boolean; botName?: string; error?: string } | null>(null);
  const [discordRoles, setDiscordRoles] = useState<DiscordRole[]>([]);
  const [rolesGuild, setRolesGuild] = useState('');
  const [isTestingDiscord, setIsTestingDiscord] = useState(false);

  // Logs state
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [syncingNow, setSyncingNow] = useState(false);

  // Bulk User Management state
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [isProcessingBulk, setIsProcessingBulk] = useState(false);
  const [bulkModalAction, setBulkModalAction] = useState<'add_group' | 'remove_group' | 'set_status' | 'delete' | null>(null);
  const [bulkTargetGroup, setBulkTargetGroup] = useState('');
  const [bulkTargetStatus, setBulkTargetStatus] = useState<'active' | 'lifetime' | 'inactive'>('active');
  const [bulkResult, setBulkResult] = useState<{ successCount: number; failedCount: number; details: string } | null>(null);

  const webhookUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/api/stripe/webhook`;

  const saveRecoveryPassword = async () => {
    setRecoveryError(null);
    if (recoveryPassword.length < 8 || recoveryPassword.length > 256) {
      setRecoveryError('Use a recovery password between 8 and 256 characters.');
      return;
    }
    if (recoveryPassword !== recoveryConfirm) {
      setRecoveryError('Recovery passwords do not match.');
      return;
    }
    setRecoveryBusy(true);
    try {
      const res = await fetch('/api/admin/recovery-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: recoveryPassword, confirmPassword: recoveryConfirm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the recovery password.');
      if (data.settings) setSettings(data.settings);
      setRecoveryPassword('');
      setRecoveryConfirm('');
      setSaveSuccessMsg('Recovery password updated. The previous setup/recovery credential no longer works.');
      setTimeout(() => setSaveSuccessMsg(null), 5000);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : 'Could not update the recovery password.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  // Fetch Users
  const fetchUsers = async () => {
    setUserLoading(true);
    try {
      const res = await fetch('/api/admin/users');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Member list unavailable.');
      setUsers(data.users);
      setSelectedUserIds(ids => ids.filter(id => data.users.some((u: UserAccount) => u.id === id)));
    } catch (err) {
      console.error('Failed to fetch users:', err);
    } finally {
      setUserLoading(false);
    }
  };

  // Fetch Settings
  const fetchSettings = async () => {
    try {
      const res = await fetch('/api/admin/settings');
      if (res.status === 401) {
        setAuthenticated(false);
        sessionStorage.removeItem('admin_auth');
        return;
      }
      const data = await res.json();
      if (data.settings) {
        setSettings(data.settings);
      }
    } catch (err) {
      console.error('Failed to fetch settings:', err);
    }
  };

  // Fetch Logs
  const fetchLogs = async () => {
    try {
      const res = await fetch('/api/admin/logs');
      const data = await res.json();
      setLogs(data.logs || []);
    } catch (err) {
      console.error('Failed to fetch logs:', err);
    }
  };

  useEffect(() => {
    if (authenticated) {
      onRefreshData();
      fetchUsers();
      fetchSettings();
      fetchLogs();
    }
  }, [authenticated]);

  // Save Settings Function
  const saveAllSettings = async (e?: React.MouseEvent | React.FormEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!settings) return;

    setIsSavingSettings(true);
    setSaveSuccessMsg(null);

    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      
      setSettings(data.settings);
      setSaveSuccessMsg('Settings saved successfully!');
      setTimeout(() => setSaveSuccessMsg(null), 3500);
      
      await onRefreshData();
      await fetchLogs();
    } catch (err: any) {
      alert(`Failed to save settings: ${err.message}`);
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Handle Trigger Password Reset
  const handleTriggerReset = async (username: string) => {
    try {
      const res = await fetch('/api/user/request-reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernameOrEmail: username }),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) throw new Error(data.error || 'Reset request failed.');
      setSaveSuccessMsg(data.message || 'Password reset requested.');
      await fetchLogs();
    } catch (err: any) {
      alert(`Error triggering reset email: ${err.message}`);
    }
  };

  // Handle Delete User
  const handleDeleteUser = async (userId: string, username: string) => {
    if (!confirm(`Permanently delete @${username} from LLDAP-Subscribe and LLDAP? This ends their sessions, closes checkout, stops recurring billing and removes their linked access roles.`)) return;
    try {
      const res = await fetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Delete failed');
      setSelectedUserIds(ids => ids.filter(id => id !== userId));
      setSaveSuccessMsg('Member deleted.');
      await fetchLogs();
      await fetchUsers();
      await onRefreshData();
    } catch (err: any) {
      await fetchUsers();
      alert(`Error: ${err.message}`);
    }
  };

  // Handle Add New Member Modal Submit
  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          email: newEmail,
          displayName: newDisplayName || newUsername,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create user');

      if (newPlan !== 'none') {
        const grant = await fetch('/api/admin/users/promote', {
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:data.user.id,plan:newPlan})
        });
        if(!grant.ok){await fetchUsers();throw Error('Account created. Retry the membership grant in Members.');}
      }

      setShowAddUserModal(false);
      setNewUsername('');
      setNewEmail('');
      setNewDisplayName('');
      await fetchUsers();
      await onRefreshData();
      await fetchLogs();
    } catch (err: any) {
      alert(`Failed to add user: ${err.message}`);
    }
  };

  // Test Stripe Connection
  const handleTestStripe = async () => {
    setIsTestingStripe(true);
    setStripeTestResult(null);
    try {
      const res = await fetch('/api/admin/stripe/test', { method: 'POST' });
      const data = await res.json();
      setStripeTestResult(data);
    } catch (err: any) {
      setStripeTestResult({ connected: false, error: err.message });
    } finally {
      setIsTestingStripe(false);
    }
  };

  // Test LLDAP Connection
  const handleTestLldap = async () => {
    if (!settings) return;
    setIsTestingLldap(true);
    setLldapTestResult(null);
    try {
      const res = await fetch('/api/admin/test-lldap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings.lldap),
      });
      const data = await res.json();
      setLldapTestResult(data);
    } catch (err: any) {
      setLldapTestResult({ connected: false, error: err.message });
    } finally {
      setIsTestingLldap(false);
    }
  };

  // Import all existing users and groups from LLDAP
  const handleImportLldapUsers = async () => {
    setIsImportingLldap(true);
    try {
      const preview = await fetch('/api/admin/lldap/import?preview=1',{method:'POST'});
      const proposed = await preview.json();
      if (!preview.ok) throw Error(proposed.error);
      if (!window.confirm(`Import ${proposed.imported} and refresh ${proposed.updated} members? Conflicts skipped: ${proposed.conflicts.join(', ') || 'none'}.`)) return;
      const res = await fetch('/api/admin/lldap/import', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      const groupsDetail = data.allGroupsDetected && data.allGroupsDetected.length > 0
        ? `\n\nDiscovered Groups: ${data.allGroupsDetected.join(', ')}\nMemberships Assigned: ${data.totalWithGroups} user accounts.`
        : '';
      alert(`LLDAP Sync Success: Imported ${data.imported} new users and updated ${data.updated} existing accounts with full group memberships!${groupsDetail}`);
      await fetchUsers();
      await onRefreshData();
      await fetchLogs();
      await handleFetchLdapGroups();
    } catch (err: any) {
      alert(`Error importing LLDAP users & groups: ${err.message}`);
    } finally {
      setIsImportingLldap(false);
    }
  };

  // Fetch all LDAP groups directly
  const handleFetchLdapGroups = async () => {
    setIsLoadingGroups(true);
    try {
      const res = await fetch('/api/admin/lldap/groups');
      const data = await res.json();
      if (data.groups) {
        setDiscoveredGroups(data.groups);
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingGroups(false);
    }
  };

  // Toggle selection of a single user
  const handleToggleSelectUser = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  // Toggle select all currently filtered users
  const handleToggleSelectAll = () => {
    const filteredIds = filteredUsers.map((u) => u.id);
    const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selectedUserIds.includes(id));
    if (allSelected) {
      setSelectedUserIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedUserIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  // Open modal for a bulk action
  const handleOpenBulkModal = (action: 'add_group' | 'remove_group' | 'set_status' | 'delete') => {
    setBulkModalAction(action);
    if (action === 'add_group' || action === 'remove_group') {
      if (discoveredGroups.length === 0) {
        handleFetchLdapGroups();
      }
      setBulkTargetGroup(settings?.lldap.subscribersGroupId || 'subscribers');
    }
  };

  // Execute bulk action across all selected accounts
  const handleExecuteBulkAction = async (action: string, customParams?: any) => {
    if (selectedUserIds.length === 0) return;
    setIsProcessingBulk(true);
    try {
      const res = await fetch('/api/admin/users/bulk-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userIds: selectedUserIds,
          action,
          params: customParams || {
            group: bulkTargetGroup,
            status: bulkTargetStatus,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Bulk operation failed');

      setBulkResult({
        successCount: data.successCount,
        failedCount: data.failedCount,
        details: data.details,
      });

      setBulkModalAction(null);
      await fetchUsers();
      await onRefreshData();
      await fetchLogs();
    } catch (err: any) {
      alert(`Bulk Action Error: ${err.message}`);
    } finally {
      setIsProcessingBulk(false);
    }
  };

  // Populate both pickers from the saved guild when the tab opens or settings are saved.
  const savedDiscord = settings?.discordLinking;
  useEffect(() => {
    if (adminTab !== 'discord' || !authenticated || !savedDiscord?.hasBotToken) return;
    const controller = new AbortController();
    fetch('/api/admin/discord-roles', { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const data = await response.json();
        if (!controller.signal.aborted) {
          setRolesGuild(data.guildId || '');
          setDiscordRoles(data.roles || []);
        }
      }).catch(() => {});
    return () => controller.abort();
  }, [adminTab, authenticated, savedDiscord]);

  // Test Discord Bot
  const handleTestDiscord = async () => {
    setIsTestingDiscord(true);
    setDiscordTestResult(null);
    try {
      const res = await fetch('/api/admin/test-discord', { method: 'POST' });
      const data = await res.json();
      setDiscordTestResult(data);
      const rolesRes = await fetch('/api/admin/discord-roles');
      const rolesData = await rolesRes.json();
      setRolesGuild(rolesData.guildId || '');
      setDiscordRoles(rolesData.roles || []);
    } catch (err: any) {
      setDiscordTestResult({ connected: false, error: err.message });
    } finally {
      setIsTestingDiscord(false);
    }
  };

  // Sync Now
  const handleSyncNow = async () => {
    setSyncingNow(true);
    try {
      const res = await fetch('/api/admin/sync-now', { method: 'POST' });
      const data = await res.json();
      if (data.libraryStats?.started || data.libraryStats?.alreadyRunning) notifyLibraryScanStarted();
      const library = data.libraryStats?.alreadyRunning ? ' A library stats scan is already running in the background.' : data.libraryStats?.started ? ' Library stats scan started in the background.' : '';
      alert(`Sync completed: Processed ${data.checked} accounts, demoted ${data.demoted} expired subscriptions.${library}`);
      await fetchUsers();
      await onRefreshData();
      await fetchLogs();
    } catch (err: any) {
      alert(`Sync failed: ${err.message}`);
    } finally {
      setSyncingNow(false);
    }
  };

  const copyWebhookUrl = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  const recoverCommand = 'docker compose exec [your-container-name] node server/recover.mjs';
  const copyRecoverCommand = () => {
    navigator.clipboard.writeText(recoverCommand);
    setCopiedRecoverCommand(true);
    setTimeout(() => setCopiedRecoverCommand(false), 2000);
  };

  const latestPromotions = new Map<string, string>();
  for (const log of logs) {
    if (log.action === 'PROMOTION' && log.success && !latestPromotions.has(log.username)) latestPromotions.set(log.username, log.timestamp);
  }
  // Overview derivations (existing data only)
  const overviewCounts = {
    active: users.filter((u) => u.subscriptionStatus === 'active').length,
    lifetime: users.filter((u) => u.subscriptionStatus === 'lifetime').length,
    inactive: users.filter((u) => u.subscriptionStatus === 'inactive').length,
    pastDue: users.filter((u) => u.subscriptionStatus === 'past_due').length,
  };
  const overviewPct = (n: number) => users.length ? Math.round((n / users.length) * 100) : 0;
  // Plan breakdown: paying recurring members per plan (trial excluded,
  // shown with the secondary states), with monthly-equivalent revenue.
  const inTrial = (u: UserAccount) => !!u.trialEndsAt && new Date(u.trialEndsAt).getTime() > Date.now();
  const planMix = ([
    ['monthly', 'Monthly', 1, settings?.stripe.monthlyPrice ?? 0],
    ['quarterly', 'Quarterly', 3, settings?.stripe.quarterlyPrice ?? 0],
    ['annual', 'Annual', 12, settings?.stripe.annualPrice ?? 0],
  ] as const).map(([plan, label, months, price]) => {
    const count = users.filter((u) => u.subscriptionStatus === 'active' && u.subscriptionPlan === plan && !inTrial(u)).length;
    return { plan, label, count, monthlyRevenue: (count * price) / months };
  });
  const planMembers = planMix.reduce((sum, entry) => sum + entry.count, 0);
  const planRevenue = planMix.reduce((sum, entry) => sum + entry.monthlyRevenue, 0);
  const sharePct = (part: number, total: number) => total ? Math.round((part / total) * 100) : 0;
  const overviewSecondary = [
    ['Trial', users.filter((u) => u.subscriptionStatus === 'active' && inTrial(u)).length, 'mix-trial'],
    ['Lifetime', overviewCounts.lifetime, 'mix-lifetime'],
    ['Past due', overviewCounts.pastDue, 'mix-pastdue'],
    ['Inactive', overviewCounts.inactive, 'mix-inactive'],
  ] as const;

  // Filtered users
  const filteredUsers = users.filter((u) => {
    const term = userSearch.trim().toLowerCase();
    const matchesSearch =
      [u.displayName, u.id, u.stripeCustomerId, u.stripeSubscriptionId].some(field => field?.toLowerCase().includes(term)) ||
      u.username.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase()) ||
      (u.discordUsername && u.discordUsername.toLowerCase().includes(userSearch.toLowerCase())) ||
      (u.discordId && u.discordId.includes(userSearch));

    if (!matchesSearch) return false;

    if (statusFilter === 'active') return u.subscriptionStatus === 'active';
    if (statusFilter === 'lifetime') return u.subscriptionStatus === 'lifetime';
    if (statusFilter === 'inactive' || statusFilter === 'past_due') return u.subscriptionStatus === statusFilter;
    if (statusFilter === 'admin') return !!u.isAdmin;
    return true;
  });

  // ==========================================
  // VIEW: LOCKED / PASSCODE PROMPT
  // ==========================================
  if (!authenticated) return <AdminAccess branding={branding} onSuccess={() => {setAuthenticated(true);sessionStorage.setItem('admin_auth','true');}} />;
  
  // ==========================================
  // VIEW: UNLOCKED ADMIN PANEL
  // ==========================================
  return (
    <div className="admin-layout">
      <LibraryScanToast />
      {/* Save Success Banner */}
      {saveSuccessMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-xs flex items-center gap-2 shadow-lg animate-fade-in">
          <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-medium">{saveSuccessMsg}</span>
        </div>
      )}

      {/* Top Title & Sync Bar */}
      <div className="admin-head flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div>
            <h2 className="text-lg font-bold text-neutral-100">Administration</h2>
            <p className="text-xs text-neutral-400">
              LLDAP-Subscribe member management
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSyncNow}
            disabled={syncingNow}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 text-xs font-medium transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
            <span>{syncingNow ? 'Reconciling...' : 'Sync Now'}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await fetch('/api/admin/logout', {method:'POST'});
              setAuthenticated(false);
              sessionStorage.removeItem('admin_auth');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 text-xs"
          >
            Lock Panel
          </button>
        </div>
      </div>

      <nav className="admin-tabs" aria-label="Administration">
        {([
          ['overview', 'Overview', Activity], ['users', 'Members', Users], ['stripe', 'Billing', CreditCard],
          ['lldap', 'Directory', Server], ['discord', 'Discord', Radio], ['bootstrap', 'Credentials', KeyRound],
          ['apps', 'Member apps', Globe], ['branding','Branding',Eye], ['logs', 'Activity log', FileText],
        ] as const).map(([id, label, Icon]) => <button key={id} type="button" aria-current={adminTab === id ? 'page' : undefined} onClick={() => setAdminTab(id)}>
          <Icon size={16}/>{label}
        </button>)}
      </nav>

      {/* ==========================================
          TAB 1: OVERVIEW DASHBOARD
      ========================================== */}
      {adminTab === 'branding' && settings && <BrandingSettings initial={settings.branding} onSaved={async()=>{await fetchSettings();await onRefreshData();}}/>}
      {adminTab === 'apps' && settings && <MemberAppsSettings initial={settings.memberApps} library={settings.memberAppLibrary} onSaved={async () => { await fetchSettings(); await onRefreshData(); }} />}
      {adminTab === 'overview' && (
        <div className="overview space-y-6">
          <div className="overview-stats">
            <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/70">
              <div className="text-neutral-400 text-xs flex items-center justify-between mb-1">
                <span>Directory Accounts</span>
                <Users className="w-4 h-4 text-neutral-500" />
              </div>
              <div className="text-2xl font-bold font-mono text-neutral-100">{users.length}</div>
              <div className="text-[11px] text-neutral-500 mt-1">LLDAP Users</div>
            </div>

            <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/70">
              <div className="text-neutral-400 text-xs flex items-center justify-between mb-1">
                <span>Recurring members</span>
                <UserCheck className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-bold font-mono text-emerald-400">
                {users.filter((u) => u.subscriptionStatus === 'active').length}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">Active subscriptions · {overviewPct(overviewCounts.active)}% of accounts</div>
            </div>

            <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/70">
              <div className="text-neutral-400 text-xs flex items-center justify-between mb-1">
                <span>Lifetime members</span>
                <Radio className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-bold font-mono text-amber-400">
                {users.filter((u) => u.subscriptionStatus === 'lifetime').length}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">Permanent access · {overviewPct(overviewCounts.lifetime)}% of accounts</div>
            </div>

            <div className="p-4 rounded-xl border border-neutral-800 bg-neutral-900/70">
              <div className="text-neutral-400 text-xs flex items-center justify-between mb-1">
                <span>Estimated MRR</span>
                <DollarSign className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-bold font-mono text-emerald-400">
                ${stats?.estimatedMonthlyRevenue || 0}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">Monthly equivalent</div>
            </div>
          </div>

          <section className="overview-mix" aria-label="Membership mix">
            <div className="overview-section-head"><h4>Membership mix</h4><span className="overview-mix-meta"><span>{users.length} accounts</span><span className={`overview-health ${stats?.lldapStatus?.connected ? 'is-ok' : 'is-warn'}`}><i />{stats?.lldapStatus?.connected ? 'Directory connected' : 'Directory needs setup'}</span></span></div>
            {users.length ? (<>
              <div className="overview-mix-bar" role="img" aria-label={planMix.map((entry) => `${entry.label} ${entry.count} members, ${sharePct(entry.count, planMembers)}%`).join(', ')}>
                {planMix.map((entry) => (
                  <i key={entry.plan} className={`mix-plan-${entry.plan}`} style={{ width: `${sharePct(entry.count, planMembers)}%` }} />
                ))}
              </div>
              <ul className="overview-plan-grid">
                {planMix.map((entry) => (
                  <li key={entry.plan} className="overview-plan-card">
                    <span className="overview-plan-name"><i className={`mix-plan-${entry.plan}`} />{entry.label}</span>
                    <strong>{entry.count}</strong>
                    <span className="overview-plan-meta">{sharePct(entry.count, planMembers)}% of paying members</span>
                    <span className="overview-plan-revenue">${entry.monthlyRevenue.toFixed(2)}/mo · {sharePct(entry.monthlyRevenue, planRevenue)}% of revenue</span>
                    <span className="overview-plan-track"><i className={`mix-plan-${entry.plan}`} style={{ width: `${sharePct(entry.monthlyRevenue, planRevenue)}%` }} /></span>
                  </li>
                ))}
              </ul>
              <ul className="overview-mix-secondary" aria-label="Other membership states">
                {overviewSecondary.map(([label, count, className]) => (
                  <li key={label}><i className={className} />{label} <strong>{count}</strong><span>{overviewPct(count)}%</span></li>
                ))}
              </ul>
            </>) : <p className="overview-empty">Nothing to chart yet. Once accounts are imported, their membership mix will show here.</p>}
          </section>

          <section aria-label="Integrations">
          <div className="overview-integrations">
            <div className="overview-integration-card is-lldap">
              <div className="overview-card-head">
                <span className="overview-brand-chip"><IntegrationBrandIcon id="lldap" /></span>
                <span className="overview-card-title">LLDAP</span>
                <span className={`overview-status ${stats?.lldapStatus?.connected ? 'is-ok' : 'is-warn'}`} title={stats?.lldapStatus?.connected ? 'GraphQL Connected' : 'Setup Required'}>
                  <i />{stats?.lldapStatus?.connected ? 'Connected' : 'Setup Needed'}
                </span>
              </div>
              <p className="overview-integration-detail"><code>{settings?.lldap.serverUrl}</code></p>
              <div className="overview-integration-foot">
                <button type="button" onClick={() => setAdminTab('lldap')} className="overview-configure">
                  <span>Configure</span><ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="overview-integration-card is-stripe">
              <div className="overview-card-head">
                <span className="overview-brand-chip"><IntegrationBrandIcon id="stripe" /></span>
                <span className="overview-card-title">Stripe</span>
                <span className={`overview-status ${!settings ? 'is-neutral' : settings.stripe.directMode ? 'is-info' : settings.stripeStatus?.hasSecretKey ? 'is-ok' : 'is-warn'}`} title={!settings ? 'Loading…' : settings.stripe.directMode ? 'Direct Mode Active' : settings.stripeStatus?.hasSecretKey ? 'Stripe Configured' : 'Secret Key Needed'}>
                  <i />{!settings ? 'Loading…' : settings.stripe.directMode ? 'Direct Mode' : settings.stripeStatus?.hasSecretKey ? 'Configured' : 'Key Needed'}
                </span>
              </div>
              <p className="overview-integration-detail">
                ${settings?.stripe.monthlyPrice} monthly · ${settings?.stripe.quarterlyPrice} quarterly · ${settings?.stripe.annualPrice} annual {settings?.stripe.currency}
              </p>
              <div className="overview-integration-foot">
                <button type="button" onClick={() => setAdminTab('stripe')} className="overview-configure">
                  <span>Configure</span><ExternalLink className="w-3 h-3" />
                </button>
                <span className={`overview-chip ${settings?.stripe.freeTrialEnabled !== false ? 'is-on' : ''}`}>{settings?.stripe.freeTrialEnabled !== false ? `${settings?.stripe.freeTrialDays ?? 2}-day trial on` : 'Free trial off'}</span>
              </div>
            </div>

            <div className="overview-integration-card is-discord">
              <div className="overview-card-head">
                <span className="overview-brand-chip"><IntegrationBrandIcon id="discord" /></span>
                <span className="overview-card-title">Discord</span>
                <span className={`overview-status ${stats?.discordStatus?.connected ? 'is-ok' : 'is-warn'}`}>
                  <i />{stats?.discordStatus?.connected ? 'Connected' : 'Not Connected'}
                </span>
              </div>
              <p className="overview-integration-detail">
                {stats?.discordStatus?.botName ? `@${stats.discordStatus.botName}` : 'No bot verified yet'} · {stats?.discordLinkedCount || 0} linked {stats?.discordLinkedCount === 1 ? 'account' : 'accounts'}
              </p>
              <div className="overview-integration-foot">
                <button type="button" onClick={() => setAdminTab('discord')} className="overview-configure">
                  <span>Configure</span><ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
          </section>
        </div>
      )}

      {/* ==========================================
          TAB 2: MEMBER MANAGEMENT
      ========================================== */}
      {adminTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  aria-label="Search members" placeholder="Search name, email or ID"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-xs text-neutral-200 focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="active">Recurring members</option>
                <option value="lifetime">Lifetime VIP</option>
                <option value="inactive">Inactive</option>
                <option value="past_due">Past due</option>
                <option value="admin">Administrators</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleImportLldapUsers}
                disabled={isImportingLldap}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-200 text-xs font-medium transition-colors"
              >
                <Download className={`w-3.5 h-3.5 ${isImportingLldap ? 'animate-bounce' : ''}`} />
                <span>{isImportingLldap ? 'Importing...' : 'Sync from LLDAP'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddUserModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Member</span>
              </button>
            </div>
          </div>

          {/* BULK ACTION CONTROLS BAR */}
          {selectedUserIds.length > 0 && (
            <div className="p-3 rounded-xl border border-indigo-500/40 bg-indigo-950/40 backdrop-blur-md shadow-xl flex flex-wrap items-center justify-between gap-3 animate-in fade-in">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm">
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>{selectedUserIds.length} Selected</span>
                </span>
                <span className="text-xs text-indigo-200">
                  Bulk sync changes to LLDAP & Discord:
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleOpenBulkModal('add_group')}
                  className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-emerald-300 font-medium transition-colors flex items-center gap-1"
                >
                  <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Add to Group</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenBulkModal('remove_group')}
                  className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-red-300 font-medium transition-colors flex items-center gap-1"
                >
                  <UserMinus className="w-3.5 h-3.5 text-red-400" />
                  <span>Remove from Group</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenBulkModal('set_status')}
                  className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-amber-300 font-medium transition-colors flex items-center gap-1"
                >
                  <Layers className="w-3.5 h-3.5 text-amber-400" />
                  <span>Change Status</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExecuteBulkAction('sync_discord')}
                  disabled={isProcessingBulk}
                  className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-indigo-300 font-medium transition-colors flex items-center gap-1"
                  title="Re-synchronize Discord subscriber roles for selected accounts"
                >
                  <Radio className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Sync Discord</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (
                      confirm(
                        `Trigger LLDAP password reset emails for ${selectedUserIds.length} selected account(s)?`
                      )
                    ) {
                      handleExecuteBulkAction('trigger_password_reset');
                    }
                  }}
                  disabled={isProcessingBulk}
                  className="px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-neutral-300 font-medium transition-colors flex items-center gap-1"
                  title="Dispatch password reset emails via LLDAP"
                >
                  <KeyRound className="w-3.5 h-3.5 text-neutral-400" />
                  <span>Reset Passwords</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenBulkModal('delete')}
                  className="px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/60 border border-red-800/60 text-red-300 font-medium transition-colors flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5 text-red-400" />
                  <span>Delete</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedUserIds([])}
                  className="px-2.5 py-1.5 rounded-lg text-neutral-400 hover:text-neutral-200 transition-colors ml-1"
                >
                  Deselect All
                </button>
              </div>
            </div>
          )}

          <div className="members-heading"><h3>Member profiles</h3><span>{filteredUsers.length} of {users.length} members</span></div>
          <MemberAdjustments ids={selectedUserIds} refresh={fetchUsers} />
          <MemberTable users={filteredUsers} selected={selectedUserIds} onSelect={handleToggleSelectUser}
            onSelectAll={handleToggleSelectAll} onEdit={setEditingUser} onReset={handleTriggerReset}
            onDelete={handleDeleteUser} promotions={latestPromotions}/>

        </div>
      )}

      {/* ==========================================
          TAB 3: STRIPE & PAYMENTS
      ========================================== */}
      {adminTab === 'stripe' && settings && (
        <div className="space-y-6">
          <div className="p-6 rounded-2xl border border-neutral-800 bg-gradient-to-r from-neutral-900 to-emerald-950/20 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-emerald-400" />
                  <h3 className="text-base font-bold text-neutral-100">Stripe Payment Gateway</h3>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      settings.stripe.directMode
                        ? 'bg-blue-950 text-blue-300 border-blue-800'
                        : settings.stripeStatus?.hasSecretKey
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                        : 'bg-neutral-800 text-neutral-400 border-neutral-700'
                    }`}
                  >
                    {settings.stripe.directMode
                      ? 'Direct Mode (Simulation Enabled)'
                      : settings.stripeStatus?.hasSecretKey
                      ? 'Stripe Keys Configured'
                      : 'Stripe Not Configured'}
                  </span>
                </div>
                <p className="text-xs text-neutral-400 max-w-2xl">
                  Accept subscriber payments directly to your Stripe account. Subscriptions automatically
                  provision users in LLDAP and assign their Discord roles.
                </p>
              </div>

              <button
                type="button"
                onClick={handleTestStripe}
                disabled={isTestingStripe}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition-colors flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isTestingStripe ? 'animate-spin' : ''}`} />
                <span>Test Stripe Connection</span>
              </button>
            </div>

            {stripeTestResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs ${
                  stripeTestResult.connected
                    ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                    : 'bg-red-950/40 border-red-800 text-red-300'
                }`}
              >
                {stripeTestResult.connected ? (
                  <div>
                    ✓ Stripe Connection Verified! Mode:{' '}
                    <strong className="uppercase font-mono">{stripeTestResult.mode}</strong> • Available
                    Balance: <strong className="font-mono">{stripeTestResult.balance}</strong>
                  </div>
                ) : (
                  <div>✕ Stripe Connection Error: {stripeTestResult.error}</div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-6">
            <div className="p-5 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-300 border-b border-neutral-800 pb-2">
                Stripe API Keys
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-neutral-300 font-medium mb-1">
                    Stripe Secret Key (STRIPE_SECRET_KEY)
                  </label>
                  <input
                    type="password"
                    value={settings.stripe.secretKey}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        stripe: { ...settings.stripe, secretKey: e.target.value },
                      })
                    }
                    placeholder={settings.stripeStatus?.hasSecretKey ? 'Configured · enter to replace' : 'sk_live_... or sk_test_...'}
                    className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-[10px] text-neutral-500">From Stripe Dashboard &gt; Developers &gt; API keys</span>
                </div>

                <div>
                  <label className="block text-neutral-300 font-medium mb-1">
                    Stripe Publishable Key (STRIPE_PUBLISHABLE_KEY)
                  </label>
                  <input
                    type="text"
                    value={settings.stripe.publishableKey}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        stripe: { ...settings.stripe, publishableKey: e.target.value },
                      })
                    }
                    placeholder="pk_live_... or pk_test_..."
                    className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-neutral-300 font-medium mb-1">
                    Stripe Webhook Secret (STRIPE_WEBHOOK_SECRET)
                  </label>
                  <input
                    type="password"
                    value={settings.stripe.webhookSecret}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        stripe: { ...settings.stripe, webhookSecret: e.target.value },
                      })
                    }
                    placeholder={settings.stripeStatus?.hasWebhookSecret ? 'Configured · enter to replace' : 'whsec_...'}
                    className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-[10px] text-neutral-500">Signing secret from your webhook endpoint in Stripe</span>
                </div>
              </div>
            </div>

            <div className="p-5 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-300">
                Stripe Webhook Endpoint URL
              </h4>
              <p className="text-xs text-neutral-400">
                Add this endpoint in your Stripe Dashboard (<a href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noopener noreferrer" className="text-emerald-400 underline">Stripe Webhooks</a>) to handle automatic promotion and demotion:
              </p>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={webhookUrl}
                  className="flex-1 px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-xs font-mono text-emerald-400 select-all"
                />
                <button
                  type="button"
                  onClick={copyWebhookUrl}
                  className="px-3 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium flex items-center gap-1"
                >
                  {copiedWebhook ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedWebhook ? 'Copied!' : 'Copy URL'}</span>
                </button>
              </div>

              <div className="text-[11px] text-neutral-500 bg-neutral-950 p-3 rounded-lg border border-neutral-850">
                <strong>Events to select in Stripe:</strong>
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  <li><code className="text-neutral-300">checkout.session.completed</code> — triggers automatic promotion & adds user to LLDAP subscribers</li>
                  <li><code className="text-neutral-300">customer.subscription.deleted</code> — triggers automatic demotion & removes user from LLDAP subscribers</li>
                  <li><code className="text-neutral-300">invoice.paid</code> — updates the paid period</li>
                  <li><code className="text-neutral-300">invoice.payment_failed</code> — marks subscription past due and demotes</li>
                </ul>
              </div>
            </div>

            <div className="p-5 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-300 border-b border-neutral-800 pb-2">
                Pricing & Subscription Tiers
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {([['monthlyPrice', 'Monthly'], ['quarterlyPrice', 'Every three months'], ['annualPrice', 'Annual']] as const).map(([key, label]) => (
                  <label key={key} className="block text-neutral-300">{label} ({settings.stripe.currency})
                    <input type="number" min="0.01" step="0.01" value={settings.stripe[key]}
                      onChange={e => setSettings({...settings, stripe:{...settings.stripe, [key]:Number(e.target.value)}})}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800"/>
                  </label>
                ))}

                <div>
                  <label className="block text-neutral-300 font-medium mb-1">Currency Code</label>
                  <input
                    type="text"
                    value={settings.stripe.currency}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        stripe: { ...settings.stripe, currency: e.target.value.toUpperCase() },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="md:col-span-3 pt-2">
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-neutral-950 border border-neutral-800">
                    <input
                      type="checkbox"
                      id="directModeSetting"
                      checked={settings.stripe.directMode}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          stripe: { ...settings.stripe, directMode: e.target.checked },
                        })
                      }
                      className="w-4 h-4 text-emerald-600 rounded bg-neutral-900 border-neutral-700 mt-0.5"
                    />
                    <label htmlFor="directModeSetting" className="text-xs text-neutral-300">
                      <strong>Enable Direct Pay Mode (Simulation / Self-Hosted Gateway)</strong>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        When enabled, subscriptions activate directly without requiring live Stripe keys.
                        Perfect for testing promotion/demotion workflows or self-hosted setups where you manually
                        collect payments.
                      </p>
                    </label>
                  </div>
                </div>

                <div className="md:col-span-3 pt-2">
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-neutral-950 border border-neutral-800">
                    <input
                      type="checkbox"
                      id="freeTrialSetting"
                      checked={settings.stripe.freeTrialEnabled !== false}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          stripe: { ...settings.stripe, freeTrialEnabled: e.target.checked },
                        })
                      }
                      className="w-4 h-4 text-emerald-600 rounded bg-neutral-900 border-neutral-700 mt-0.5"
                    />
                    <div className="flex-1">
                      <label htmlFor="freeTrialSetting" className="text-xs text-neutral-300">
                        <strong>Enable free trial</strong>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          New subscribers get {settings.stripe.freeTrialDays ?? 2} days free
                          on any billing cycle. It is only advertised on the Monthly card.
                          When off, the trial note is hidden and everyone is charged normally.
                        </p>
                      </label>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-2.5">
                        <label htmlFor="freeTrialDays" className="flex items-center gap-2 text-xs text-neutral-300">
                          Trial length
                          <input
                            type="number"
                            id="freeTrialDays"
                            min={1}
                            max={90}
                            step={1}
                            disabled={settings.stripe.freeTrialEnabled === false}
                            value={settings.stripe.freeTrialDays ?? 2}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                stripe: {
                                  ...settings.stripe,
                                  freeTrialDays: Number(e.target.value),
                                },
                              })
                            }
                            className="w-20 px-2 py-1 rounded bg-neutral-900 border border-neutral-700 text-xs text-neutral-200 disabled:opacity-40"
                          />
                          days
                        </label>
                        <label htmlFor="freeTrialCardUpfront" className="flex items-center gap-2 text-xs text-neutral-300">
                          <input
                            type="checkbox"
                            id="freeTrialCardUpfront"
                            disabled={settings.stripe.freeTrialEnabled === false}
                            checked={settings.stripe.freeTrialCardRequiredUpfront !== false}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                stripe: {
                                  ...settings.stripe,
                                  freeTrialCardRequiredUpfront: e.target.checked,
                                },
                              })
                            }
                            className="w-4 h-4 text-emerald-600 rounded bg-neutral-900 border-neutral-700 disabled:opacity-40"
                          />
                          Card required upfront
                          <span className="text-[11px] text-neutral-500">
                            Off: card only required to renew
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={saveAllSettings}
                disabled={isSavingSettings}
                className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow-lg shadow-emerald-950 transition-colors flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>{isSavingSettings ? 'Saving...' : 'Save Stripe Settings'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          TAB 4: LLDAP DIRECTORY SETTINGS
      ========================================== */}
      {adminTab === 'lldap' && settings && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-bold text-neutral-100">LLDAP Server Configuration</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestLldap}
                  disabled={isTestingLldap}
                  className="px-3 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium transition-colors flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${isTestingLldap ? 'animate-spin' : ''}`} />
                  <span>Test Connection</span>
                </button>
                <button
                  type="button"
                  onClick={handleImportLldapUsers}
                  disabled={isImportingLldap}
                  className="px-3 py-1 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-500/40 text-indigo-200 text-xs font-medium transition-colors flex items-center gap-1.5"
                >
                  <Download className={`w-3 h-3 ${isImportingLldap ? 'animate-spin' : ''}`} />
                  <span>{isImportingLldap ? 'Syncing...' : 'Sync Users & Groups'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleFetchLdapGroups}
                  disabled={isLoadingGroups}
                  className="px-3 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-xs font-medium transition-colors flex items-center gap-1.5"
                >
                  <Users className={`w-3 h-3 ${isLoadingGroups ? 'animate-spin' : ''}`} />
                  <span>Scan Groups</span>
                </button>
              </div>
            </div>

            {lldapTestResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                  lldapTestResult.connected
                    ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                    : 'bg-red-950/40 border-red-800 text-red-300'
                }`}
              >
                {lldapTestResult.connected ? (
                  <div className="space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5 text-emerald-300">
                      <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        LLDAP Connected successfully via {lldapTestResult.protocol === 'ldap' ? 'Native LDAP Protocol' : 'LLDAP Web API'}!
                      </span>
                    </div>
                    <div className="text-neutral-300 text-[11px] leading-relaxed">
                      Bound as <code className="text-emerald-300 font-mono">{lldapTestResult.bindDnUsed || settings.lldap.adminUser}</code>.
                      Found <strong className="text-neutral-100">{lldapTestResult.userCount || 0} user accounts</strong>
                      {typeof lldapTestResult.groupCount === 'number' && (
                        <> and <strong className="text-neutral-100">{lldapTestResult.groupCount} LDAP groups</strong>: {lldapTestResult.groupsFound?.join(', ') || 'none'}</>
                      )}.
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                      <span>LLDAP Connection Failed: {lldapTestResult.error}</span>
                    </div>
                    {lldapTestResult.diagnosticAdvice && (
                      <div className="p-3 rounded-lg bg-neutral-950/90 border border-amber-900/50 text-amber-200 mt-2 text-xs leading-relaxed space-y-1.5">
                        <div className="font-semibold flex items-center gap-1.5 text-amber-300">
                          <Wifi className="w-4 h-4 text-amber-400" />
                          <span>Local Network vs Cloud Environment Notice</span>
                        </div>
                        <p className="text-neutral-300 text-[11px]">
                          {lldapTestResult.diagnosticAdvice}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  LDAP Server URL (LDAP_SERVER_URL)
                </label>
                <input
                  type="text"
                  value={settings.lldap.serverUrl}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, serverUrl: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[10px] text-neutral-500">
                  HTTP/GraphQL Web port (e.g. http://lldap:17170 or http://localhost:17170)
                </span>
              </div>

              <label className="block text-neutral-300 font-medium">
                LDAP password setup URL
                <input type="url" value={settings.lldap.nativeUrl || ''}
                  onChange={e => setSettings({ ...settings, lldap: { ...settings.lldap, nativeUrl: e.target.value.trim() } })}
                  placeholder="ldap://directory:3890"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono" />
                <span className="block mt-1 text-[11px] text-neutral-400">
                  Set this when LDAP uses a custom host or port. Otherwise the web host is used with port 3890 (LDAP) or 6360 (LDAPS for HTTPS).
                </span>
              </label>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">Base DN (LDAP_BASE_DN)</label>
                <input
                  type="text"
                  value={settings.lldap.baseDn}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, baseDn: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  Admin Username (LDAP_BIND_DN)
                </label>
                <input
                  type="text"
                  value={settings.lldap.adminUser}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, adminUser: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  Admin Password (LDAP_BIND_PASSWORD)
                </label>
                <div className="relative">
                  <input
                    type={showLldapPassword ? 'text' : 'password'}
                    value={settings.lldap.adminPassword || ''}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        lldap: { ...settings.lldap, adminPassword: e.target.value },
                      })
                    }
                    placeholder="••••••••"
                    className="w-full pl-3 pr-10 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLldapPassword(!showLldapPassword)}
                    className="absolute right-2.5 top-2.5 text-neutral-500 hover:text-neutral-300 transition-colors"
                    title={showLldapPassword ? 'Hide password' : 'Show password'}
                  >
                    {showLldapPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  Subscribers Group Name / ID (SUBSCRIBERS_GROUP_ID)
                </label>
                <input
                  type="text"
                  value={settings.lldap.subscribersGroupId}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, subscribersGroupId: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  Admin Group Name / ID (ADMIN_GROUP_ID)
                </label>
                <input
                  type="text"
                  value={settings.lldap.adminGroupId}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, adminGroupId: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[10px] text-neutral-500">Users in this group get panel admin access</span>
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">Service Name (SERVICE_NAME)</label>
                <input
                  type="text"
                  value={settings.lldap.serviceName}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, serviceName: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  Service Login URL (LLDAP_LOGIN_URL)
                </label>
                <input
                  type="text"
                  value={settings.lldap.serviceUrl}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      lldap: { ...settings.lldap, serviceUrl: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={saveAllSettings}
                disabled={isSavingSettings}
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow-md transition-colors flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>{isSavingSettings ? 'Saving...' : 'Save LLDAP Settings'}</span>
              </button>
            </div>

            {discoveredGroups.length > 0 && (
              <div className="pt-4 border-t border-neutral-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-400" />
                    <h4 className="text-xs font-bold text-neutral-200">
                      Discovered LDAP Groups ({discoveredGroups.length})
                    </h4>
                  </div>
                  <span className="text-[10px] text-neutral-500">
                    Click to quickly assign any group as your Subscriber or Lifetime role
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {discoveredGroups.map((g) => (
                    <div
                      key={g.cn}
                      className="p-3 rounded-lg border border-neutral-800 bg-neutral-950 flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-neutral-200">
                          {g.cn}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-400 font-mono">
                          {g.memberCount} member{g.memberCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSettings({
                              ...settings,
                              lldap: {
                                ...settings.lldap,
                                subscribersGroupId: g.cn,
                                subscribersGroupName: g.cn,
                              },
                            });
                          }}
                          className="px-2 py-1 rounded bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-800/50 text-emerald-300 text-[10px] transition-colors"
                        >
                          Set as Subscribers Group
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSettings({
                              ...settings,
                              lldap: {
                                ...settings.lldap,
                                lifetimeGroupId: g.cn,
                                lifetimeGroupName: g.cn,
                              },
                            });
                          }}
                          className="px-2 py-1 rounded bg-amber-950/60 hover:bg-amber-900/60 border border-amber-800/50 text-amber-300 text-[10px] transition-colors"
                        >
                          Set as Lifetime Group
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==========================================
          TAB 5: DISCORD BOT SETTINGS
      ========================================== */}
      {adminTab === 'discord' && settings && !savedDiscord && (
        <p role="status" className="portal-panel p-5">Restart the LLDAP-Subscribe server and refresh this page to configure Discord linking.</p>
      )}
      {adminTab === 'discord' && settings && savedDiscord && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl border border-neutral-800 bg-neutral-900/70 space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-bold text-neutral-100">Discord Bot Configuration</h3>
              </div>
              <button
                type="button"
                onClick={handleTestDiscord}
                disabled={isTestingDiscord}
                className="px-3 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium transition-colors flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3 h-3 ${isTestingDiscord ? 'animate-spin' : ''}`} />
                <span>Test Bot & Roles</span>
              </button>
            </div>

            <label className="discord-invite-setting">Discord invite or support link
              <input type="url" maxLength={2048} required={settings.memberApps?.plex.enabled} value={settings.memberApps?.discordInviteUrl || ''} placeholder="https://discord.gg/your-invite" onChange={e => setSettings({ ...settings, memberApps: { ...normalizeMemberApps(settings.memberApps), discordInviteUrl: e.target.value } })} />
              <small>Shown below Membership on the homepage and in member app help. Required for Plex invitations; works even when bot integration is disabled.</small>
            </label>
            {discordTestResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs ${
                  discordTestResult.connected && !discordTestResult.error
                    ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                    : 'bg-red-950/40 border-red-800 text-red-300'
                }`}
              >
                {discordTestResult.connected && !discordTestResult.error
                  ? `✓ Bot verified: @${discordTestResult.botName}`
                  : `Discord error: ${discordTestResult.error}`}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="md:col-span-2">
                <label className="block text-neutral-300 font-medium mb-1">
                  Discord Bot Token (DISCORD_BOT_TOKEN)
                </label>
                <input
                  type="password"
                  value={settings.discord.botToken}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      discord: { ...settings.discord, botToken: e.target.value },
                    })
                  }
                  placeholder={savedDiscord?.hasBotToken ? 'Configured · enter to replace' : 'Paste bot token from Discord Developer Portal'}
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">Guild ID (DISCORD_GUILD_ID)</label>
                <input
                  type="text"
                  value={settings.discord.guildId}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      discord: { ...settings.discord, guildId: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              {(['subscriberRoleId', 'lifetimeRoleId'] as const).map(key => {
                const roles = rolesGuild === settings.discord.guildId ? discordRoles : [];
                const value = settings.discord[key];
                return <label key={key} className="block text-neutral-300 font-medium">
                  {key === 'subscriberRoleId' ? 'Subscriber role' : 'Lifetime role'}
                  <select className="block w-full mt-1 px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800"
                    value={value} onChange={e => setSettings({...settings,discord:{...settings.discord,[key]:e.target.value}})}>
                    <option value="">{key === 'subscriberRoleId' ? 'No subscriber role' : 'Use subscriber role'}</option>
                    {value && !roles.some(role => role.id === value) && <option value={value}>Current role · {value}</option>}
                    {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
                  </select>
                </label>;
              })}
              {(!discordRoles.length || rolesGuild !== settings.discord.guildId) && (
                <p className="md:col-span-2 text-neutral-400">Save your bot token and guild ID, then select Test Bot &amp; Roles to load the role choices.</p>
              )}

              <div className="flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  id="botEnabled"
                  checked={settings.discord.enabled}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      discord: { ...settings.discord, enabled: e.target.checked },
                    })
                  }
                  className="w-4 h-4 text-indigo-600 rounded bg-neutral-950 border-neutral-800"
                />
                <label htmlFor="botEnabled" className="text-neutral-300 font-medium">
                  Enable Discord integration
                </label>
              </div>
            </div>

            <section className="border-t border-neutral-800 pt-4 space-y-3">
              <h4 className="font-semibold">Member account linking</h4>
              <p className="text-sm text-neutral-400">Members can optionally link their own Discord account to receive their rank.</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <label>OAuth client ID
                  <input className="block w-full mt-1 p-2 rounded-lg bg-neutral-950 border border-neutral-800"
                    value={settings.discord.clientId || ''} placeholder={savedDiscord?.clientId || 'Application ID'}
                    onChange={e=>setSettings({...settings,discord:{...settings.discord,clientId:e.target.value.trim()}})}/>
                </label>
                <label>OAuth client secret
                  <input className="block w-full mt-1 p-2 rounded-lg bg-neutral-950 border border-neutral-800"
                    type="password" autoComplete="new-password" value={settings.discord.clientSecret || ''}
                    placeholder={savedDiscord?.hasClientSecret ? 'Configured · enter to replace' : 'Client secret'}
                    onChange={e=>setSettings({...settings,discord:{...settings.discord,clientSecret:e.target.value.trim()}})}/>
                </label>
              </div>
              {savedDiscord?.callbackUrl && <label className="block text-sm">Redirect URL for Discord OAuth2
                <input readOnly value={savedDiscord.callbackUrl} onFocus={e=>e.target.select()}
                  className="block w-full mt-1 p-2 rounded-lg bg-neutral-950 border border-neutral-800 font-mono text-xs"/>
              </label>}
              {savedDiscord && <p aria-live="polite" className="text-sm text-neutral-300">
                {savedDiscord.problems.length ? 'Saved linking settings: ' + savedDiscord.problems.join(' ') : 'Member linking is enabled. Register the redirect URL in your Discord application.'}
              </p>}
            </section>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={saveAllSettings}
                disabled={isSavingSettings}
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow-md transition-colors flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>{isSavingSettings ? 'Saving...' : 'Save Discord Settings'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          TAB 6: BOOTSTRAP ADMIN SETTINGS
      ========================================== */}
      {adminTab === 'bootstrap' && (
        <section className="portal-panel p-5 space-y-4">
          <div>
            <h3>Administrator access</h3>
            <p>Sign in with a directory account in the configured administrator group. For host recovery, run this command on the host:</p>
            <div className="mt-2 flex items-stretch gap-2">
              <pre className="flex-1 min-w-0 overflow-x-auto rounded-lg bg-neutral-950 border border-neutral-800 px-3 py-2 font-mono text-xs text-neutral-100"><code>{recoverCommand}</code></pre>
              <button
                type="button"
                onClick={copyRecoverCommand}
                aria-label="Copy recovery command"
                className="shrink-0 px-3 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium flex items-center gap-1"
              >
                {copiedRecoverCommand ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                <span>{copiedRecoverCommand ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>
          <form
            className="space-y-3 max-w-md"
            onSubmit={(e) => { e.preventDefault(); void saveRecoveryPassword(); }}
          >
            <div>
              <h4 className="text-sm font-semibold">Recovery password</h4>
              <p className="text-xs text-neutral-400">
                {settings?.bootstrapAdmin?.hasRecoveryPassword
                  ? 'A custom recovery password is set. Setting a new one replaces it; the previous credential stops working.'
                  : 'Set a recovery password to override the default created during setup. The setup default stops working once this is set.'}
              </p>
            </div>
            <label className="block text-xs">
              New recovery password
              <span className="relative block mt-1">
                <input
                  type={showRecoveryPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={256}
                  value={recoveryPassword}
                  onChange={(e) => setRecoveryPassword(e.target.value)}
                  className="w-full pr-10"
                  aria-label="New recovery password"
                />
                <button
                  type="button"
                  onClick={() => setShowRecoveryPassword(!showRecoveryPassword)}
                  title={showRecoveryPassword ? 'Hide password' : 'Show password'}
                  aria-label={showRecoveryPassword ? 'Hide recovery password' : 'Show recovery password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                >
                  {showRecoveryPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </span>
            </label>
            <label className="block text-xs">
              Confirm recovery password
              <input
                type={showRecoveryPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                maxLength={256}
                value={recoveryConfirm}
                onChange={(e) => setRecoveryConfirm(e.target.value)}
                className="block w-full mt-1"
                aria-label="Confirm recovery password"
              />
            </label>
            {recoveryError && <p role="alert" className="text-xs text-red-300">{recoveryError}</p>}
            <button
              type="submit"
              disabled={recoveryBusy || !recoveryPassword || !recoveryConfirm}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5"
            >
              <KeyRound className="w-4 h-4" />
              <span>{recoveryBusy ? 'Saving...' : 'Set recovery password'}</span>
            </button>
          </form>
        </section>
      )}

      {/* ==========================================
          TAB 7: AUDIT LOGS
      ========================================== */}
      {adminTab === 'logs' && (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-neutral-100">Audit & Synchronization Trail</h3>
            <button
              type="button"
              onClick={fetchLogs}
              className="text-xs text-neutral-400 hover:text-neutral-200 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="border border-neutral-800 rounded-lg overflow-hidden max-h-[600px] overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-neutral-950 text-neutral-400 border-b border-neutral-800 sticky top-0">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                  <th className="py-2.5 px-3 font-semibold">Action</th>
                  <th className="py-2.5 px-3 font-semibold">Target User</th>
                  <th className="py-2.5 px-3 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-850">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-neutral-500">
                      No logs recorded
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="hover:bg-neutral-800/40 transition-colors">
                      <td className="py-2 px-3 text-neutral-500 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            log.action === 'PROMOTION'
                              ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/40'
                              : log.action === 'DEMOTION'
                              ? 'bg-red-950 text-red-400 border border-red-800/40'
                              : log.action === 'MANUAL_EDIT'
                              ? 'bg-amber-950 text-amber-400 border border-amber-800/40'
                              : 'bg-indigo-950 text-indigo-400 border border-indigo-800/40'
                          }`}
                        >
                          {log.action}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-neutral-200 font-semibold">{log.username}</td>
                      <td className="py-2 px-3 text-neutral-300 break-words">{log.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editingUser && <MemberEditor member={editingUser} onClose={() => setEditingUser(null)}
        onSaved={async () => { await Promise.all([fetchUsers(), fetchLogs(), onRefreshData()]); }}/>}
      {/* BULK ACTION: ADD OR REMOVE GROUP MODAL */}
      {(bulkModalAction === 'add_group' || bulkModalAction === 'remove_group') && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-neutral-700 bg-neutral-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-neutral-100 flex items-center gap-2">
                  {bulkModalAction === 'add_group' ? (
                    <>
                      <UserPlus className="w-4 h-4 text-emerald-400" />
                      <span>Bulk Add to LDAP Group</span>
                    </>
                  ) : (
                    <>
                      <UserMinus className="w-4 h-4 text-red-400" />
                      <span>Bulk Remove from LDAP Group</span>
                    </>
                  )}
                </h3>
                <span className="text-[11px] text-neutral-400">
                  Targeting {selectedUserIds.length} selected user account(s)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setBulkModalAction(null)}
                className="text-neutral-500 hover:text-neutral-300 text-xs px-2"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  Select LDAP Group:
                </label>
                <div className="space-y-2">
                  <select
                    value={bulkTargetGroup}
                    onChange={(e) => setBulkTargetGroup(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 focus:outline-none"
                  >
                    <option value={settings?.lldap.subscribersGroupId || 'subscribers'}>
                      {settings?.lldap.subscribersGroupId || 'subscribers'} (Subscribers Group)
                    </option>
                    {settings?.lldap.lifetimeGroupId && (
                      <option value={settings.lldap.lifetimeGroupId}>
                        {settings.lldap.lifetimeGroupId} (Lifetime VIP Group)
                      </option>
                    )}
                    {settings?.lldap.adminGroupId && (
                      <option value={settings.lldap.adminGroupId}>
                        {settings.lldap.adminGroupId} (Admin Group)
                      </option>
                    )}
                    {discoveredGroups
                      .filter(
                        (g) =>
                          g.cn !== settings?.lldap.subscribersGroupId &&
                          g.cn !== settings?.lldap.lifetimeGroupId &&
                          g.cn !== settings?.lldap.adminGroupId
                      )
                      .map((g) => (
                        <option key={g.cn} value={g.cn}>
                          {g.cn} ({g.memberCount} member{g.memberCount === 1 ? '' : 's'})
                        </option>
                      ))}
                    <option value="__custom__">+ Custom Group Name...</option>
                  </select>

                  {bulkTargetGroup === '__custom__' && (
                    <input
                      type="text"
                      placeholder="Type custom LDAP group cn (e.g. subscribers)"
                      onChange={(e) => setBulkTargetGroup(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-indigo-500 text-neutral-100 font-mono focus:outline-none"
                      autoFocus
                    />
                  )}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-400 text-[11px] leading-relaxed">
                <strong>Sync Behavior:</strong> This change will update the group's{' '}
                <code className="text-indigo-300 font-mono">member</code> attribute in your LDAP
                directory and synchronize their role privileges across this panel and Discord.
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-800">
                <button
                  type="button"
                  onClick={() => setBulkModalAction(null)}
                  disabled={isProcessingBulk}
                  className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleExecuteBulkAction(bulkModalAction)}
                  disabled={isProcessingBulk || !bulkTargetGroup || bulkTargetGroup === '__custom__'}
                  className={`px-4 py-2 rounded-lg font-medium text-white flex items-center gap-1.5 ${
                    bulkModalAction === 'add_group'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-red-600 hover:bg-red-500'
                  }`}
                >
                  {isProcessingBulk ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Syncing with LLDAP...</span>
                    </>
                  ) : bulkModalAction === 'add_group' ? (
                    <span>Add {selectedUserIds.length} Accounts to Group</span>
                  ) : (
                    <span>Remove {selectedUserIds.length} Accounts from Group</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK ACTION: CHANGE STATUS MODAL */}
      {bulkModalAction === 'set_status' && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-neutral-700 bg-neutral-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-neutral-100 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-amber-400" />
                  <span>Bulk Change Subscription Status</span>
                </h3>
                <span className="text-[11px] text-neutral-400">
                  Targeting {selectedUserIds.length} selected user account(s)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setBulkModalAction(null)}
                className="text-neutral-500 hover:text-neutral-300 text-xs px-2"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="block text-neutral-300 font-medium mb-1">
                  New Subscription Status:
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <label
                    className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between transition-colors ${
                      bulkTargetStatus === 'active'
                        ? 'border-emerald-500 bg-emerald-950/30 text-emerald-200'
                        : 'border-neutral-800 bg-neutral-950 text-neutral-300'
                    }`}
                  >
                    <div>
                      <div className="font-bold flex items-center gap-1.5">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Recurring members Subscriber</span>
                      </div>
                      <div className="text-[11px] text-neutral-400 mt-0.5">
                        Adds users to <code className="font-mono text-emerald-300">subscribers</code> group and assigns Discord role
                      </div>
                    </div>
                    <input
                      type="radio"
                      name="bulkStatus"
                      value="active"
                      checked={bulkTargetStatus === 'active'}
                      onChange={() => setBulkTargetStatus('active')}
                      className="text-emerald-600"
                    />
                  </label>

                  <label
                    className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between transition-colors ${
                      bulkTargetStatus === 'lifetime'
                        ? 'border-amber-500 bg-amber-950/30 text-amber-200'
                        : 'border-neutral-800 bg-neutral-950 text-neutral-300'
                    }`}
                  >
                    <div>
                      <div className="font-bold flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-amber-400" />
                        <span>Lifetime VIP Member</span>
                      </div>
                      <div className="text-[11px] text-neutral-400 mt-0.5">
                        Adds users to <code className="font-mono text-amber-300">lifetime</code> group with permanent access
                      </div>
                    </div>
                    <input
                      type="radio"
                      name="bulkStatus"
                      value="lifetime"
                      checked={bulkTargetStatus === 'lifetime'}
                      onChange={() => setBulkTargetStatus('lifetime')}
                      className="text-amber-600"
                    />
                  </label>

                  <label
                    className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between transition-colors ${
                      bulkTargetStatus === 'inactive'
                        ? 'border-neutral-500 bg-neutral-800 text-neutral-100'
                        : 'border-neutral-800 bg-neutral-950 text-neutral-300'
                    }`}
                  >
                    <div>
                      <div className="font-bold">Inactive / Free Account</div>
                      <div className="text-[11px] text-neutral-400 mt-0.5">
                        Removes users from LLDAP subscriber groups & revokes Discord subscriber roles
                      </div>
                    </div>
                    <input
                      type="radio"
                      name="bulkStatus"
                      value="inactive"
                      checked={bulkTargetStatus === 'inactive'}
                      onChange={() => setBulkTargetStatus('inactive')}
                      className="text-neutral-400"
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-800">
                <button
                  type="button"
                  onClick={() => setBulkModalAction(null)}
                  disabled={isProcessingBulk}
                  className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleExecuteBulkAction('set_status')}
                  disabled={isProcessingBulk}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 font-medium text-white flex items-center gap-1.5"
                >
                  {isProcessingBulk ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Updating & Syncing...</span>
                    </>
                  ) : (
                    <span>Apply to {selectedUserIds.length} Accounts</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK ACTION: DELETE CONFIRMATION MODAL */}
      {bulkModalAction === 'delete' && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-red-800 bg-neutral-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <h3 className="text-base font-bold text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400" />
                <span>Delete {selectedUserIds.length} User Accounts?</span>
              </h3>
              <button
                type="button"
                onClick={() => setBulkModalAction(null)}
                className="text-neutral-500 hover:text-neutral-300 text-xs px-2"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-neutral-300 leading-relaxed">
              Are you sure you want to permanently delete{' '}
              <strong className="text-white font-mono">{selectedUserIds.length} account(s)</strong>?
              This ends their sessions, stops recurring billing, closes pending checkout and removes their access roles, LLDAP-Subscribe profiles and LLDAP accounts.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => setBulkModalAction(null)}
                disabled={isProcessingBulk}
                className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleExecuteBulkAction('delete')}
                disabled={isProcessingBulk}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 font-medium text-white text-xs flex items-center gap-1.5"
              >
                {isProcessingBulk ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting Accounts...</span>
                  </>
                ) : (
                  <span>Delete {selectedUserIds.length} Accounts</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK ACTION RESULT MODAL */}
      {bulkResult && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-neutral-700 bg-neutral-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <h3 className="text-base font-bold text-neutral-100 flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-400" />
                <span>Bulk Sync Completed</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setBulkResult(null);
                  setSelectedUserIds([]);
                }}
                className="text-neutral-500 hover:text-neutral-300 text-xs px-2"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-neutral-950 border border-neutral-800 space-y-1">
                <div className="text-emerald-300 font-semibold">{bulkResult.details}</div>
                <div className="text-neutral-400">
                  {bulkResult.successCount} account(s) updated in database and synchronized with
                  LLDAP directory.
                  {bulkResult.failedCount > 0 && (
                    <span className="text-red-400 ml-1">
                      ({bulkResult.failedCount} had errors)
                    </span>
                  )}
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setBulkResult(null);
                    setSelectedUserIds([]);
                  }}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {showAddUserModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-neutral-700 bg-neutral-900 p-6 shadow-2xl">
            <h3 className="text-base font-bold text-neutral-100 mb-1">Add Member to Directory</h3>
            <p className="text-xs text-neutral-400 mb-4">
              Directly creates an account in LLDAP and applies subscription privileges.
            </p>

            <form onSubmit={handleAddMember} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-neutral-300 font-medium mb-1">Username</label>
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                  required
                  placeholder="e.g. charlie"
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">Email</label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  required
                  placeholder="e.g. charlie@example.com"
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">Display Name (Optional)</label>
                <input
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="e.g. Charlie B."
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-neutral-300 font-medium mb-1">Initial Tier</label>
                <select
                  value={newPlan}
                  onChange={(e) => setNewPlan(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 focus:outline-none"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                  <option value="lifetime">Lifetime VIP (Permanent access)</option>
                  <option value="none">Free Account (No group access yet)</option>
                </select>
              </div>



              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddUserModal(false)}
                  className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                >
                  Add Member
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
