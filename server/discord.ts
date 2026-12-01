import {roleConfigSafe} from './legacy.ts';
import { storage } from './storage.ts';

export interface DiscordStatus {
  connected: boolean;
  botName?: string;
  botId?: string;
  guildName?: string;
  error?: string;
}

export interface DiscordRole {
  id: string;
  name: string;
  color: number;
  managed?: boolean;
}

class DiscordService {
  private getConfig() {
    return storage.getSettings().discord;
  }

  private getHeaders() {
    const { botToken } = this.getConfig();
    return {
      Authorization: `Bot ${botToken.trim()}`,
      'Content-Type': 'application/json',
      'User-Agent': 'LLDAP-Subscribe/0.1',
    };
  }

  /**
   * Test Discord Bot token and guild access
   */
  public async testConnection(): Promise<DiscordStatus> {
    const config = this.getConfig();
    if (!config.botToken) {
      return { connected: false, error: 'Discord Bot Token is not configured' };
    }

    try {
      // 1. Check Bot Identity
      const meRes = await fetch('https://discord.com/api/v10/users/@me', {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      });

      if (!meRes.ok) {
        return {
          connected: false,
          error: `Discord Bot authentication failed: HTTP ${meRes.status} (invalid token)`,
        };
      }

      const botData = await meRes.json();

      // 2. Check Guild if configured
      let guildName: string | undefined;
      if (config.guildId) {
        const guildRes = await fetch(`https://discord.com/api/v10/guilds/${config.guildId.trim()}`, {
          headers: this.getHeaders(),
          signal: AbortSignal.timeout(5000),
        });
        if (guildRes.ok) {
          const guildData = await guildRes.json();
          guildName = guildData.name;
        } else {
          return {
            connected: true,
            botName: botData.username,
            botId: botData.id,
            error: `Bot is valid, but cannot access Guild ID ${config.guildId}. Ensure the bot has been invited to the server.`,
          };
        }
      }

      return {
        connected: true,
        botName: botData.username,
        botId: botData.id,
        guildName,
      };
    } catch (err: any) {
      return {
        connected: false,
        error: err.message || 'Failed to connect to Discord API',
      };
    }
  }

  /**
   * Fetch all roles from the configured guild
   */
  public async getGuildRoles(): Promise<DiscordRole[]> {
    const config = this.getConfig();
    if (!config.botToken || !config.guildId) return [];

    try {
      const res = await fetch(`https://discord.com/api/v10/guilds/${config.guildId.trim()}/roles`, {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return [];
      const roles = await res.json();
      return roles.map((r: any) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        managed: Boolean(r.managed),
      }));
    } catch {
      return [];
    }
  }

  /**
   * Assign Discord Role to a user (Promotion)
   */
  public async assignRole(discordUserId: string, roleId: string): Promise<boolean> {
    const config = this.getConfig();
    if (!config.enabled || !roleConfigSafe() || !config.botToken || !config.guildId || !roleId || !discordUserId) return false;

    try {
      const cleanUserId = discordUserId.trim();
      const cleanRoleId = roleId.trim();
      const cleanGuildId = config.guildId.trim();

      const url = `https://discord.com/api/v10/guilds/${cleanGuildId}/members/${cleanUserId}/roles/${cleanRoleId}`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok) {
        console.warn(`[Discord] Could not assign role ${roleId} to user ${discordUserId}: HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Discord] Role assignment error: ${err.message}`);
      return false;
    }
  }

  /**
   * Remove Discord Role from a user (Demotion)
   */
  public async removeRole(discordUserId: string, roleId: string): Promise<boolean> {
    const config = this.getConfig();
    if (!config.enabled || !roleConfigSafe() || !config.botToken || !config.guildId || !roleId || !discordUserId) return false;

    try {
      const cleanUserId = discordUserId.trim();
      const cleanRoleId = roleId.trim();
      const cleanGuildId = config.guildId.trim();

      const url = `https://discord.com/api/v10/guilds/${cleanGuildId}/members/${cleanUserId}/roles/${cleanRoleId}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok && res.status !== 404) {
        console.warn(`[Discord] Could not remove role ${roleId} from user ${discordUserId}: HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err: any) {
      console.warn(`[Discord] Role removal error: ${err.message}`);
      return false;
    }
  }

  public async syncChannelRoles(id:string,rank:'active'|'lifetime'|'inactive') {
    const c=this.getConfig();
    const wanted=rank==='active'?c.subscriberRoleId:rank==='lifetime'?c.lifetimeRoleId || c.subscriberRoleId:'';
    let complete=true;
    for(const role of new Set([c.subscriberRoleId,c.lifetimeRoleId].filter(Boolean))){
      const ok=role===wanted?await this.assignRole(id,role):await this.removeRole(id,role);
      if(!ok)complete=false;
    }
    return complete && Boolean(wanted);
  }

  /**
   * Fetch Discord User profile
   */
  public async fetchUser(discordUserId: string): Promise<{ username: string; id: string } | null> {
    const config = this.getConfig();
    if (!config.botToken || !discordUserId) return null;

    try {
      const res = await fetch(`https://discord.com/api/v10/users/${discordUserId.trim()}`, {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = await res.json();
        return {
          username: data.global_name || data.username,
          id: data.id,
        };
      }
      return null;
    } catch {
      return null;
    }
  }
}

export const discordService = new DiscordService();
