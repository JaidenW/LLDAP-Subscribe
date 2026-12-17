import { storage } from './storage.ts';
import { lldapService } from './lldap.ts';
import { stripeService } from './stripe.ts';
import { discordService } from './discord.ts';
import { revokeMemberSessions } from './sessions.ts';

const inProgress = new Set<string>();

export async function removeMember(id: string) {
  const user = storage.getUsers().find((member) => member.id === id);
  if (!user) throw new Error('Member no longer exists.');
  const settings = storage.getSettings();
  const bindUser = lldapService.getCleanUsername(settings.lldap.adminUser);
  if (
    [bindUser, settings.bootstrapAdmin.username].some(
      (name) => name.toLowerCase() === user.username.toLowerCase(),
    ) ||
    user.id === 'admin'
  ) {
    throw new Error(
      'This account is used to administer LLDAP-Subscribe or its directory.',
    );
  }
  if (stripeService.isOpeningCheckout(id))
    throw new Error('Checkout is opening. Retry deletion shortly.');
  if (inProgress.has(id)) throw new Error('Deletion is already in progress.');
  inProgress.add(id);
  try {
    if(user.directoryUuid){
      const [found]=await lldapService.findMembers('uid',user.username);
      if(found && found.uuid!==user.directoryUuid)throw Error('The directory identity changed. Review this member before deleting.');
    }
    storage.saveUser({ ...user, removalPending: true });
    revokeMemberSessions(id,user.username);
    await stripeService.stopRecurringBilling(user);
    if (user.discordVerified && user.discordId && (user.hasDiscordRole || settings.discord.enabled)) {
      const roles = new Set(
        [
          settings.discord.subscriberRoleId,
          settings.discord.lifetimeRoleId,
        ].filter(Boolean),
      );
      for (const role of roles) {
        if (!(await discordService.removeRole(user.discordId, role))) {
          throw new Error(
            'Discord role removal failed. Check the connection and retry deletion.',
          );
        }
      }
    }
    if (!(await lldapService.deleteUserFromLdap(user.username))) {
      throw new Error(
        'The directory still contains this account. Check its permissions and retry deletion.',
      );
    }
    storage.deleteUser(id);
    storage.addAuditLog(
      'MANUAL_EDIT',
      user.username,
      'Member deleted from LLDAP-Subscribe and LLDAP.',
      true,
    );
  } finally {
    inProgress.delete(id);
  }
}
