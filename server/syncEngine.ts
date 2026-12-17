import { guildRolesFor,rankFromRoles } from './legacy.ts';
import { plans, type Plan } from '../src/plans.ts';
import { storage } from './storage.ts';
import { lldapService } from './lldap.ts';
import { discordService } from './discord.ts';
import type { UserAccount } from './types.ts';

class SyncEngine {
  /**
   * Promote user to subscriber or lifetime member
   */
  public async promoteUser(
    userId: string,
    plan: Plan | 'lifetime' = 'monthly',
    source = 'Stripe Subscription',
  ): Promise<UserAccount> {
    const user = storage.getUser(userId);
    if (!user || user.removalPending) {
      throw new Error(`User with ID or username "${userId}" not found`);
    }

    const settings = storage.getSettings();
    const isLifetime = plan === 'lifetime';
    const lldapGroupId = isLifetime
      ? settings.lldap.lifetimeGroupId
      : settings.lldap.subscribersGroupId;
    const rank = isLifetime ? 'lifetime' : 'active';
    await this.setDirectoryRank(user, rank);
    const discordSuccess = Boolean(
      user.discordVerified &&
      user.discordId &&
      settings.discord.enabled &&
      (await discordService.syncChannelRoles(user.discordId, rank)),
    );

    // 3. Update database record
    if (
      user.subscriptionStatus === 'inactive' ||
      (!user.subscribedAt && source === 'Stripe Checkout')
    ) {
      user.subscribedAt = new Date().toISOString();
    }
    if (source === 'Admin Dashboard') user.managedAccess = true;
    user.subscriptionStatus = isLifetime ? 'lifetime' : 'active';
    user.subscriptionPlan = plan;
    user.inLdapGroup = true;
    user.hasDiscordRole = user.discordId ? discordSuccess : false;

    if (!isLifetime) {
      const periodEnd = new Date();
      const day = periodEnd.getUTCDate();
      periodEnd.setUTCDate(1);
      periodEnd.setUTCMonth(
        periodEnd.getUTCMonth() + plans.find((p) => p.id === plan)!.months + 1,
        0,
      );
      periodEnd.setUTCDate(Math.min(day, periodEnd.getUTCDate()));
      user.currentPeriodEnd = periodEnd.toISOString();
    } else {
      user.currentPeriodEnd = undefined;
    }

    storage.saveUser(user);

    // 4. Log event
    const discordNote = user.discordId
      ? ` • Discord role ${discordSuccess ? 'assigned' : 'pending/unreachable'}`
      : ' • No Discord account linked';
    storage.addAuditLog(
      'PROMOTION',
      user.username,
      `Promoted to ${plan.toUpperCase()} via ${source}. LLDAP group "${lldapGroupId}" granted${discordNote}.`,
      true,
    );

    return user;
  }

  /**
   * Demote user when subscription expires or cancels
   */
  public async demoteUser(
    userId: string,
    reason = 'Subscription cancelled or payment lapsed',
  ): Promise<UserAccount> {
    const user = storage.getUser(userId);
    if (!user) {
      throw new Error(`User with ID or username "${userId}" not found`);
    }

    const settings = storage.getSettings();

    await this.setDirectoryRank(user, 'inactive');
    if (user.discordVerified && user.discordId && settings.discord.enabled)
      await discordService.syncChannelRoles(user.discordId, 'inactive');

    // 3. Update record
    user.subscriptionStatus = 'inactive';
    user.subscriptionPlan = 'none';
    user.inLdapGroup = false;
    user.hasDiscordRole = false;
    storage.saveUser(user);

    // 4. Log event
    storage.addAuditLog(
      'DEMOTION',
      user.username,
      `Demoted. Reason: ${reason}. Access to LLDAP subscribers group revoked.`,
      true,
    );

    return user;
  }

  /**
   * Manually update member subscription, ranks, groups, and privileges
   */
  public async updateUserManual(
    userId: string,
    updates: Partial<UserAccount>,
  ): Promise<UserAccount> {
    const user = storage.getUser(userId);
    if (!user) {
      throw new Error(`User with ID or username "${userId}" not found`);
    }

    const settings = storage.getSettings();

    if (user.removalPending)
      throw new Error('Deletion is pending for this member.');
    const saveProgress = (change: Partial<UserAccount>) => {
      const current = storage.getUser(userId);
      if (!current || current.removalPending)
        throw new Error('Member unavailable.');
      return storage.saveUser({ ...current, ...change });
    };
    const discordId =
      updates.discordId === undefined
        ? user.discordId
        : updates.discordId.trim();
    if (updates.discordId !== undefined && discordId !== user.discordId)
      throw Error('Members must verify their own Discord identity.');
    if (updates.hasDiscordRole && !user.discordVerified)
      throw Error('Verify the Discord account before assigning roles.');
    const wantsRole = updates.hasDiscordRole ?? user.hasDiscordRole;
    if (updates.hasDiscordRole && !discordId)
      throw new Error('Link a Discord ID before assigning a role.');
    if (updates.email !== undefined || updates.displayName !== undefined) {
      const email = (updates.email ?? user.email).trim().toLowerCase();
      const displayName = (updates.displayName ?? user.displayName).trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !displayName)
        throw new Error('Enter a display name and a valid email address.');
      if (
        storage
          .getUsers()
          .some(
            (other) =>
              other.id !== user.id && other.email.toLowerCase() === email,
          )
      )
        throw new Error('That email belongs to another member.');
      if (email !== user.email || displayName !== user.displayName) {
        await lldapService.updateMemberProfile(
          user.username,
          email,
          displayName,
        );
        saveProgress({ email, displayName });
      }
      updates.email = email;
      updates.displayName = displayName;
    }
    const role = settings.discord.subscriberRoleId;
    if (
      user.hasDiscordRole &&
      user.discordId &&
      (!wantsRole || discordId !== user.discordId)
    ) {
      if (!(await discordService.removeRole(user.discordId, role)))
        throw new Error('Could not remove the previous Discord role.');
      saveProgress({ hasDiscordRole: false });
    }
    if (
      wantsRole &&
      discordId &&
      (!user.hasDiscordRole || discordId !== user.discordId)
    ) {
      if (!(await discordService.assignRole(discordId, role)))
        throw new Error('Could not assign the Discord role.');
      saveProgress({
        discordId,
        discordUsername:
          discordId === user.discordId ? user.discordUsername : undefined,
        hasDiscordRole: true,
      });
    }
    if (discordId !== user.discordId) {
      updates.discordUsername = undefined;
      updates.hasDiscordRole = Boolean(discordId && wantsRole);
    }
    if (
      typeof updates.inLdapGroup === 'boolean' &&
      updates.inLdapGroup !== user.inLdapGroup
    ) {
      const group = settings.lldap.subscribersGroupId;
      const ok = updates.inLdapGroup
        ? await lldapService.addUserToGroup(user.username, group)
        : await lldapService.removeUserFromGroup(user.username, group);
      if (!ok)
        throw new Error('The directory did not confirm the group change.');
      const groups = (user.groups || []).filter(
        (g) => g.toLowerCase() !== group.toLowerCase(),
      );
      updates.groups = updates.inLdapGroup ? [...groups, group] : groups;
    }
    if (
      (updates.subscriptionStatus === 'active' ||
        updates.subscriptionStatus === 'lifetime') &&
      user.subscriptionStatus === 'inactive'
    ) {
      updates.subscribedAt = new Date().toISOString();
    }
    if (
      updates.subscriptionStatus &&
      updates.subscriptionStatus !== user.subscriptionStatus
    ) {
      const rank =
        updates.subscriptionStatus === 'past_due'
          ? 'inactive'
          : updates.subscriptionStatus;
      await this.setDirectoryRank(user, rank);
      updates.managedAccess = true;
      updates.inLdapGroup = rank !== 'inactive';
    }
    const updatedUser = saveProgress(updates);
    storage.addAuditLog(
      'MANUAL_EDIT',
      user.username,
      `Admin manually modified user rank/groups: status=${updatedUser.subscriptionStatus}, plan=${updatedUser.subscriptionPlan}, ldapGroup=${updatedUser.inLdapGroup}, admin=${!!updatedUser.isAdmin}`,
      true,
    );

    return updatedUser;
  }

  /**
   * Link Discord Account to User
   */
  public async linkDiscord(
    userId: string,
    discordId: string,
    discordUsername?: string,
  ): Promise<UserAccount> {
    const user = storage.getUser(userId);
    if (!user) {
      throw new Error(`User "${userId}" not found`);
    }

    if (
      user.removalPending ||
      (user.upgradeDiscordId && user.upgradeDiscordId !== discordId) ||
      (user.legacyDiscordId && user.legacyDiscordId !== discordId) ||
      storage
        .getUsers()
        .some(
          (m) =>
            m.id !== user.id &&
            (m.upgradeDiscordId === discordId ||
              m.legacyDiscordId === discordId ||
              (m.discordVerified && m.discordId === discordId)),
        )
    )
      throw Error('Discord identity already associated with a member.');
    user.discordVerified = true;
    user.discordId = discordId.trim();
    storage.saveUser(user);
    user.discordUsername = discordUsername?.trim() || discordId.trim();

    const settings = storage.getSettings();
    if (
      user.subscriptionStatus === 'active' ||
      user.subscriptionStatus === 'lifetime'
    ) {
      const isLifetime = user.subscriptionStatus === 'lifetime';
      const roleId = isLifetime
        ? settings.discord.lifetimeRoleId || settings.discord.subscriberRoleId
        : settings.discord.subscriberRoleId;

      if (roleId && settings.discord.enabled) {
        const assigned = await discordService.assignRole(
          user.discordId,
          roleId,
        );
        user.hasDiscordRole = assigned;
      }
    }

    storage.saveUser(user);
    storage.addAuditLog(
      'DISCORD_LINK',
      user.username,
      `Linked Discord account ${user.discordUsername} (${user.discordId}). Rank sync applied.`,
      true,
    );

    return user;
  }

  /**
   * Unlink Discord Account
   */
  public async unlinkDiscord(userId: string): Promise<UserAccount> {
    const user = storage.getUser(userId);
    if (!user) {
      throw new Error(`User "${userId}" not found`);
    }

    if (user.discordVerified && user.discordId) {
      const settings = storage.getSettings();
      for (const role of new Set(
        [
          settings.discord.subscriberRoleId,
          settings.discord.lifetimeRoleId,
        ].filter(Boolean),
      ))
        if (!(await discordService.removeRole(user.discordId, role, { throwOnFailure: true })))
          throw Error('Discord is unavailable. Retry unlinking.');
    }
    user.discordVerified = false;
    user.discordId = undefined;
    user.discordUsername = undefined;
    user.discordRoles = undefined;
    user.discordRolesCheckedAt = undefined;
    user.hasDiscordRole = false;
    storage.saveUser(user);

    storage.addAuditLog(
      'DISCORD_LINK',
      user.username,
      'Unlinked Discord account.',
      true,
    );

    return user;
  }

  /**
   * Periodic reconciliation
   */
  public async setDirectoryRank(
    u: UserAccount,
    rank: 'active' | 'lifetime' | 'inactive',
  ) {
    const { lldap } = storage.getSettings();
    const [directory] = await lldapService.findMembers('uid', u.username);
    if (!directory || (u.directoryUuid && u.directoryUuid !== directory.uuid))
      throw Error('Directory identity unavailable.');
    const target =
      rank === 'active'
        ? lldap.subscribersGroupId
        : rank === 'lifetime'
          ? lldap.lifetimeGroupId
          : '';
    for (const group of new Set(
      [target, lldap.subscribersGroupId, lldap.lifetimeGroupId].filter(Boolean),
    )) {
      const present = directory.groups.some(
        (g) =>
          String(g.id) === group ||
          g.displayName.toLowerCase() === group.toLowerCase(),
      );
      if (
        group === target &&
        !present &&
        !(await lldapService.addUserToGroup(u.username, group))
      )
        throw Error('Could not grant directory membership.');
      if (
        group !== target &&
        present &&
        !(await lldapService.removeUserFromGroup(u.username, group))
      )
        throw Error('Could not remove directory membership.');
    }
  }

  public async reconcileAll(): Promise<{ checked: number; demoted: number }> {
    const users = storage.getUsers();
    let demoted = 0;
    const config = storage.getSettings().discord;
    const roleNames = new Map(
      (config.enabled &&
      users.some((u) => u.legacyDiscordId || u.discordVerified)
        ? await discordService.getGuildRoles()
        : []
      ).map((r) => [r.id, r.name]),
    );
    for (const snapshot of users) {
      try {
        const u = storage.getUser(snapshot.id);
        if (!u || u.removalPending) continue;
        if (
          u.discordVerified &&
          u.discordId &&
          storage.getSettings().discord.enabled
        ) {
          const rank =
            u.subscriptionStatus === 'past_due'
              ? 'inactive'
              : u.subscriptionStatus;
          const assigned = await discordService.syncChannelRoles(
            u.discordId,
            rank,
          );
          if (assigned !== u.hasDiscordRole)
            storage.saveUser({ ...u, hasDiscordRole: assigned });
        }
        let roles: string[] | undefined;
        const discordId =
          u.legacyDiscordId || (u.discordVerified && u.discordId);
        if (discordId && config.enabled && config.guildId && config.botToken) {
          try {
            roles = await guildRolesFor(discordId);
            const fresh = storage.getUser(u.id);
            if (!fresh || fresh.removalPending) continue;
            const list = roles.map((id) => ({
              id,
              name: roleNames.get(id) || id,
            }));
            if (
              !fresh.discordRolesCheckedAt ||
              JSON.stringify(fresh.discordRoles) !== JSON.stringify(list)
            )
              storage.saveUser({
                ...fresh,
                discordRoles: list,
                discordRolesCheckedAt: new Date().toISOString(),
              });
          } catch (error) {
            storage.addAuditLog(
              'SYNC',
              u.username,
              (error as Error).message,
              false,
            );
          }
        }
        if (u.stripeSubscriptionId) continue;
        const deadline = u.migrationEnd || u.currentPeriodEnd;
        let rank: 'active' | 'lifetime' | 'inactive' | undefined;
        if (
          u.legacyDiscordId &&
          process.env.LEGACY_ROLE_SYNC === 'true' &&
          !(Date.parse(u.creditUntil || '') > Date.now()) &&
          !u.managedAccess &&
          !u.migrationEnd &&
          storage.getSettings().discord.enabled &&
          (process.env.LEGACY_SUBSCRIBER_ROLE_ID ||
            process.env.LEGACY_LIFETIME_ROLE_ID)
        ) {
          if (!roles) continue;
          rank = rankFromRoles(roles) || 'inactive';
          if (!u.legacyRoleManaged) {
            if (
              rank === 'inactive' ||
              (u.subscriptionStatus === 'lifetime' && rank !== 'lifetime')
            )
              continue;
            const fresh = storage.getUser(u.id);
            if (!fresh || fresh.managedAccess || fresh.removalPending) continue;
            storage.saveUser({ ...fresh, legacyRoleManaged: true });
          }
        } else if (
          deadline &&
          Date.parse(deadline) <= Date.now() &&
          u.subscriptionStatus !== 'inactive'
        )
          rank = 'inactive';
        const current = storage.getUser(u.id);
        if (
          !rank ||
          !current ||
          current.stripeSubscriptionId ||
          current.subscriptionStatus !== u.subscriptionStatus ||
          current.migrationEnd !== u.migrationEnd ||
          current.currentPeriodEnd !== u.currentPeriodEnd ||
          rank === current.subscriptionStatus
        )
          continue;
        await this.setDirectoryRank(current, rank);
        const assigned = Boolean(
          current.discordVerified &&
          current.discordId &&
          storage.getSettings().discord.enabled &&
          (await discordService.syncChannelRoles(current.discordId, rank)),
        );
        storage.saveUser({
          ...storage.getUser(current.id)!,
          subscriptionStatus: rank,
          subscriptionPlan:
            rank === 'lifetime'
              ? 'lifetime'
              : rank === 'active'
                ? 'monthly'
                : 'none',
          inLdapGroup: rank !== 'inactive',
          hasDiscordRole: assigned,
          currentPeriodEnd: undefined,
          creditUntil: undefined,
        });
        if (rank === 'inactive') demoted++;
      } catch (error) {
        storage.addAuditLog(
          'SYNC',
          snapshot.username,
          (error as Error).message,
          false,
        );
      }
    }

    storage.addAuditLog(
      'SYNC',
      'System',
      `Full sync check completed. Processed ${users.length} accounts, demoted ${demoted} expired.`,
      true,
    );

    return { checked: users.length, demoted };
  }

  /**
   * Execute bulk action across multiple users and sync changes to LLDAP & Discord
   */
  public async executeBulkAction(
    userIds: string[],
    action:
      | 'add_group'
      | 'remove_group'
      | 'set_status'
      | 'sync_discord'
      | 'trigger_password_reset',
    params?: {
      group?: string;
      status?: 'active' | 'lifetime' | 'inactive';
      plan?: 'monthly' | 'lifetime' | 'none';
      grantAdmin?: boolean;
    },
  ): Promise<{
    action: string;
    totalRequested: number;
    successCount: number;
    failedCount: number;
    affectedUsernames: string[];
    errors: Array<{ userId: string; error: string }>;
    details: string;
  }> {
    const settings = storage.getSettings();
    const allUsers = storage.getUsers();
    const targetUsers = allUsers.filter(
      (u) => userIds.includes(u.id) || userIds.includes(u.username),
    );

    const affectedUsernames: string[] = [];
    const errors: Array<{ userId: string; error: string }> = [];

    if (action === 'add_group') {
      const targetGroup = (
        params?.group ||
        settings.lldap.subscribersGroupId ||
        'subscribers'
      ).trim();
      const usernames = targetUsers.map((u) => u.username);
      const { success, failed } = await lldapService.bulkAddUsersToGroup(
        usernames,
        targetGroup,
      );

      for (const f of failed) {
        errors.push({ userId: f.user, error: f.error });
      }

      for (const user of targetUsers) {
        if (
          success
            .map((s) => s.toLowerCase())
            .includes(user.username.toLowerCase())
        ) {
          affectedUsernames.push(user.username);
          user.groups = Array.from(
            new Set([...(user.groups || []), targetGroup]),
          );

          if (
            targetGroup.toLowerCase() ===
            settings.lldap.subscribersGroupId.toLowerCase()
          ) {
            user.inLdapGroup = true;
            user.subscriptionStatus = 'active';
            user.subscriptionPlan = 'monthly';
            if (!user.currentPeriodEnd) {
              const d = new Date();
              d.setDate(d.getDate() + 30);
              user.currentPeriodEnd = d.toISOString();
            }
            if (
              user.discordVerified &&
              user.discordId &&
              settings.discord.enabled &&
              settings.discord.subscriberRoleId
            ) {
              await discordService
                .assignRole(user.discordId, settings.discord.subscriberRoleId)
                .catch(() => {});
              user.hasDiscordRole = true;
            }
          } else if (
            targetGroup.toLowerCase() ===
            settings.lldap.lifetimeGroupId.toLowerCase()
          ) {
            user.inLdapGroup = true;
            user.subscriptionStatus = 'lifetime';
            user.subscriptionPlan = 'lifetime';
            user.currentPeriodEnd = undefined;
            if (
              user.discordVerified &&
              user.discordId &&
              settings.discord.enabled &&
              settings.discord.lifetimeRoleId
            ) {
              await discordService
                .assignRole(user.discordId, settings.discord.lifetimeRoleId)
                .catch(() => {});
              user.hasDiscordRole = true;
            }
          } else if (
            targetGroup.toLowerCase() ===
            (settings.lldap.adminGroupId || 'lldap_admin').toLowerCase()
          ) {
            user.isAdmin = true;
          }

          storage.saveUser(user);
        }
      }

      storage.addAuditLog(
        'BULK_EDIT',
        'admin',
        `Bulk added ${affectedUsernames.length} users to LLDAP group "${targetGroup}": ${affectedUsernames.join(', ')}`,
        true,
      );

      return {
        action,
        totalRequested: userIds.length,
        successCount: affectedUsernames.length,
        failedCount: errors.length,
        affectedUsernames,
        errors,
        details: `Successfully added ${affectedUsernames.length} account(s) to LDAP group "${targetGroup}".`,
      };
    }

    if (action === 'remove_group') {
      const targetGroup = (
        params?.group ||
        settings.lldap.subscribersGroupId ||
        'subscribers'
      ).trim();
      const usernames = targetUsers.map((u) => u.username);
      const { success, failed } = await lldapService.bulkRemoveUsersFromGroup(
        usernames,
        targetGroup,
      );

      for (const f of failed) {
        errors.push({ userId: f.user, error: f.error });
      }

      for (const user of targetUsers) {
        if (
          success
            .map((s) => s.toLowerCase())
            .includes(user.username.toLowerCase())
        ) {
          affectedUsernames.push(user.username);
          user.groups = (user.groups || []).filter(
            (g) => g.toLowerCase() !== targetGroup.toLowerCase(),
          );

          if (
            targetGroup.toLowerCase() ===
            settings.lldap.subscribersGroupId.toLowerCase()
          ) {
            user.inLdapGroup = false;
            if (user.subscriptionStatus === 'active') {
              user.subscriptionStatus = 'inactive';
              user.subscriptionPlan = 'none';
            }
            if (
              user.discordVerified &&
              user.discordId &&
              settings.discord.subscriberRoleId
            ) {
              await discordService
                .removeRole(user.discordId, settings.discord.subscriberRoleId)
                .catch(() => {});
              user.hasDiscordRole = false;
            }
          } else if (
            targetGroup.toLowerCase() ===
            settings.lldap.lifetimeGroupId.toLowerCase()
          ) {
            user.inLdapGroup = false;
            if (user.subscriptionStatus === 'lifetime') {
              user.subscriptionStatus = 'inactive';
              user.subscriptionPlan = 'none';
            }
            if (
              user.discordVerified &&
              user.discordId &&
              settings.discord.lifetimeRoleId
            ) {
              await discordService
                .removeRole(user.discordId, settings.discord.lifetimeRoleId)
                .catch(() => {});
              user.hasDiscordRole = false;
            }
          } else if (
            targetGroup.toLowerCase() ===
            (settings.lldap.adminGroupId || 'lldap_admin').toLowerCase()
          ) {
            user.isAdmin = false;
          }

          storage.saveUser(user);
        }
      }

      storage.addAuditLog(
        'BULK_EDIT',
        'admin',
        `Bulk removed ${affectedUsernames.length} users from LLDAP group "${targetGroup}": ${affectedUsernames.join(', ')}`,
        true,
      );

      return {
        action,
        totalRequested: userIds.length,
        successCount: affectedUsernames.length,
        failedCount: errors.length,
        affectedUsernames,
        errors,
        details: `Successfully removed ${affectedUsernames.length} account(s) from LDAP group "${targetGroup}".`,
      };
    }

    if (action === 'set_status') {
      const targetStatus = params?.status || 'active';
      const targetPlan =
        params?.plan ||
        (targetStatus === 'lifetime'
          ? 'lifetime'
          : targetStatus === 'active'
            ? 'monthly'
            : 'none');

      for (const user of targetUsers) {
        try {
          if (targetStatus === 'active') {
            await lldapService.addUserToGroup(
              user.username,
              settings.lldap.subscribersGroupId,
            );
            user.inLdapGroup = true;
            user.subscriptionStatus = 'active';
            user.subscriptionPlan = 'monthly';
            user.groups = Array.from(
              new Set([
                ...(user.groups || []),
                settings.lldap.subscribersGroupId,
              ]),
            );
            const d = new Date();
            d.setDate(d.getDate() + 30);
            user.currentPeriodEnd = d.toISOString();

            if (
              user.discordVerified &&
              user.discordId &&
              settings.discord.enabled &&
              settings.discord.subscriberRoleId
            ) {
              await discordService
                .assignRole(user.discordId, settings.discord.subscriberRoleId)
                .catch(() => {});
              user.hasDiscordRole = true;
            }
          } else if (targetStatus === 'lifetime') {
            await lldapService.addUserToGroup(
              user.username,
              settings.lldap.lifetimeGroupId,
            );
            user.inLdapGroup = true;
            user.subscriptionStatus = 'lifetime';
            user.subscriptionPlan = 'lifetime';
            user.groups = Array.from(
              new Set([...(user.groups || []), settings.lldap.lifetimeGroupId]),
            );
            user.currentPeriodEnd = undefined;

            if (
              user.discordVerified &&
              user.discordId &&
              settings.discord.enabled &&
              settings.discord.lifetimeRoleId
            ) {
              await discordService
                .assignRole(user.discordId, settings.discord.lifetimeRoleId)
                .catch(() => {});
              user.hasDiscordRole = true;
            }
          } else {
            // Inactive
            await lldapService.removeUserFromGroup(
              user.username,
              settings.lldap.subscribersGroupId,
            );
            if (settings.lldap.lifetimeGroupId) {
              await lldapService.removeUserFromGroup(
                user.username,
                settings.lldap.lifetimeGroupId,
              );
            }
            user.inLdapGroup = false;
            user.subscriptionStatus = 'inactive';
            user.subscriptionPlan = 'none';
            user.groups = (user.groups || []).filter(
              (g) =>
                g.toLowerCase() !==
                  settings.lldap.subscribersGroupId.toLowerCase() &&
                g.toLowerCase() !==
                  settings.lldap.lifetimeGroupId.toLowerCase(),
            );

            if (user.discordVerified && user.discordId) {
              if (settings.discord.subscriberRoleId) {
                await discordService
                  .removeRole(user.discordId, settings.discord.subscriberRoleId)
                  .catch(() => {});
              }
              if (settings.discord.lifetimeRoleId) {
                await discordService
                  .removeRole(user.discordId, settings.discord.lifetimeRoleId)
                  .catch(() => {});
              }
              user.hasDiscordRole = false;
            }
          }

          storage.saveUser(user);
          affectedUsernames.push(user.username);
        } catch (err: any) {
          errors.push({
            userId: user.username,
            error: err.message || 'Status update failed',
          });
        }
      }

      storage.addAuditLog(
        'BULK_EDIT',
        'admin',
        `Bulk updated status to "${targetStatus}" (${targetPlan}) for ${affectedUsernames.length} accounts: ${affectedUsernames.join(', ')}`,
        true,
      );

      return {
        action,
        totalRequested: userIds.length,
        successCount: affectedUsernames.length,
        failedCount: errors.length,
        affectedUsernames,
        errors,
        details: `Updated subscription status to "${targetStatus}" for ${affectedUsernames.length} account(s) and synced to LLDAP.`,
      };
    }

    if (action === 'sync_discord') {
      for (const user of targetUsers) {
        if (!user.discordVerified || !user.discordId) {
          errors.push({
            userId: user.username,
            error: 'No Discord account linked',
          });
          continue;
        }

        try {
          if (user.subscriptionStatus === 'active') {
            await discordService.assignRole(
              user.discordId,
              settings.discord.subscriberRoleId,
            );
            user.hasDiscordRole = true;
          } else if (user.subscriptionStatus === 'lifetime') {
            const role =
              settings.discord.lifetimeRoleId ||
              settings.discord.subscriberRoleId;
            await discordService.assignRole(user.discordId, role);
            user.hasDiscordRole = true;
          } else {
            if (settings.discord.subscriberRoleId) {
              await discordService.removeRole(
                user.discordId,
                settings.discord.subscriberRoleId,
              );
            }
            if (settings.discord.lifetimeRoleId) {
              await discordService.removeRole(
                user.discordId,
                settings.discord.lifetimeRoleId,
              );
            }
            user.hasDiscordRole = false;
          }
          storage.saveUser(user);
          affectedUsernames.push(user.username);
        } catch (err: any) {
          errors.push({
            userId: user.username,
            error: err.message || 'Discord sync failed',
          });
        }
      }

      return {
        action,
        totalRequested: userIds.length,
        successCount: affectedUsernames.length,
        failedCount: errors.length,
        affectedUsernames,
        errors,
        details: `Synchronized Discord roles for ${affectedUsernames.length} user(s).`,
      };
    }

    if (action === 'trigger_password_reset') {
      for (const user of targetUsers) {
        try {
          await lldapService.requestPasswordReset(user.username);
          affectedUsernames.push(user.username);
        } catch (err: any) {
          errors.push({
            userId: user.username,
            error: err.message || 'Reset dispatch failed',
          });
        }
      }

      storage.addAuditLog(
        'BULK_EDIT',
        'admin',
        `Bulk triggered password reset emails for ${affectedUsernames.length} accounts: ${affectedUsernames.join(', ')}`,
        true,
      );

      return {
        action,
        totalRequested: userIds.length,
        successCount: affectedUsernames.length,
        failedCount: errors.length,
        affectedUsernames,
        errors,
        details: `Dispatched password reset emails for ${affectedUsernames.length} account(s) via LLDAP.`,
      };
    }

    throw new Error(`Unsupported bulk action: ${action}`);
  }
}

export const syncEngine = new SyncEngine();
