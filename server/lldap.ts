import { Client, Change, Attribute, EqualityFilter } from 'ldapts';
import { storage } from './storage.ts';
import type { LLDAPConfig, UserAccount } from './types.ts';

export interface LLDAPStatus {
  connected: boolean;
  serverUrl: string;
  protocol?: 'ldap' | 'http';
  endpointTested?: string;
  bindDnUsed?: string;
  error?: string;
  userCount?: number;
  groupCount?: number;
  groupsFound?: string[];
  isPrivateLan?: boolean;
  isCloudEnvironment?: boolean;
  diagnosticAdvice?: string;
}

export interface LLDAPUserRecord {
  uuid?: string;
  attributes?: {name:string;value:string[]}[];
  id: string;
  email: string;
  displayName?: string;
  groups?: Array<{ id: string | number; displayName?: string }>;
}

export interface LLDAPGroupInfo {
  cn: string;
  memberCount: number;
  members: string[];
}

class LLDAPService {
  private token: string | null = null;
  private tokenExpiry = 0;

  private getConfig() {
    return storage.getSettings().lldap;
  }

  /**
   * Check if an IP/hostname is a private local network address (RFC 1918 / loopback)
   */
  public isPrivateNetwork(urlStr: string): boolean {
    try {
      const parsed = new URL(
        urlStr.includes('://') ? urlStr : `ldap://${urlStr}`,
      );
      const host = parsed.hostname.toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1' || host === '::1')
        return true;
      if (host.startsWith('192.168.') || host.startsWith('10.')) return true;
      if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)) return true;
      if (
        host.endsWith('.local') ||
        host.endsWith('.lan') ||
        host.endsWith('.internal')
      )
        return true;
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Check if running in a cloud hosted sandbox
   */
  public isCloudHosted(): boolean {
    return !!(
      process.env.K_SERVICE ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GAE_INSTANCE ||
      process.env.CONTAINER_SANDBOX
    );
  }

  /**
   * Resolve root Base DN (e.g. dc=example,dc=com), People DN (ou=people,dc=example,dc=com), and Groups DN (ou=groups,dc=example,dc=com)
   */
  public resolveLdapDns(baseDnInput?: string) {
    const raw = (baseDnInput || this.getConfig().baseDn || 'dc=example,dc=com')
      .trim()
      .replace(/^,+|,+$/g, '');
    let rootBaseDn = raw;
    if (rootBaseDn.toLowerCase().startsWith('ou=people,')) {
      rootBaseDn = rootBaseDn.slice('ou=people,'.length);
    }
    const peopleDn = `ou=people,${rootBaseDn}`;
    const groupsDn = `ou=groups,${rootBaseDn}`;
    return { rootBaseDn, peopleDn, groupsDn };
  }

  /**
   * Resolve full Bind DN from user input (supports short "admin" or full "uid=admin,ou=people,dc=example,dc=com")
   */
  public resolveBindDn(inputUser: string, baseDnInput?: string): string {
    const clean = (inputUser || '').trim();
    if (clean.toLowerCase().includes('dc=')) {
      return clean; // Already a full DN
    }
    const { peopleDn } = this.resolveLdapDns(baseDnInput);
    return `uid=${clean},${peopleDn}`;
  }

  /**
   * Clean admin username to get simple short username ID (e.g. "admin")
   */
  public getCleanUsername(user: string): string {
    let clean = (user || '').trim();
    if (clean.toLowerCase().startsWith('uid=')) {
      clean = clean.split(',')[0].replace(/^uid=/i, '');
    } else if (clean.toLowerCase().startsWith('cn=')) {
      clean = clean.split(',')[0].replace(/^cn=/i, '');
    }
    return clean;
  }

  /**
   * Parse host and port from URL string
   */
  public parseHostAndPort(
    rawUrl: string,
    defaultPort = 3890,
  ): { host: string; port: number; isSsl: boolean } {
    let clean = rawUrl.trim();
    const isSsl = clean.startsWith('ldaps://') || clean.startsWith('https://');
    clean = clean.replace(/^[a-zA-Z]+:\/\//, '');
    const [hostPort] = clean.split('/');
    const [host, portStr] = hostPort.split(':');
    const port = portStr ? parseInt(portStr, 10) : isSsl ? 636 : defaultPort;
    return {
      host: host || 'localhost',
      port: isNaN(port) ? defaultPort : port,
      isSsl,
    };
  }

  /**
   * Get native LDAP client
   */
  public getLdapClient(rawUrl?: string): Client {
    const config = this.getConfig();
    const targetUrl = rawUrl || config.nativeUrl || config.serverUrl;
    const { host, port, isSsl } = this.parseHostAndPort(targetUrl, 3890);
    const ldapUrl = `${isSsl ? 'ldaps' : 'ldap'}://${host}:${port}`;

    return new Client({
      url: ldapUrl,
      timeout: 6000,
      connectTimeout: 6000,
      strictDN: false,
      tlsOptions: {
        rejectUnauthorized: true,
      },
    });
  }

  /**
   * Fetch all LDAP groups and build a mapping of username -> group names
   */
  public async getLdapGroupsMap(
    customUrl?: string,
    customConfig?: any,
  ): Promise<{
    userGroupsMap: Map<string, string[]>;
    groupsList: LLDAPGroupInfo[];
  }> {
    const config = customConfig || this.getConfig();
    const { groupsDn, peopleDn, rootBaseDn } = this.resolveLdapDns(
      config.baseDn,
    );
    const bindDn = this.resolveBindDn(config.adminUser, config.baseDn);
    const userGroupsMap = new Map<string, string[]>();
    const groupsList: LLDAPGroupInfo[] = [];

    // 1. Try Native LDAP
    try {
      const client = this.getLdapClient(customUrl || config.serverUrl);
      await client.bind(bindDn, config.adminPassword || '');

      const { searchEntries: groupEntries } = await client.search(groupsDn, {
        scope: 'sub',
        filter: '(objectClass=*)',
        attributes: [
          'cn',
          'member',
          'uniqueMember',
          'memberUid',
          'description',
        ],
      });

      for (const entry of groupEntries) {
        const groupName = String(entry.cn || '').trim();
        if (!groupName) continue;

        const rawMembers = Array.isArray(entry.member)
          ? entry.member
          : entry.member
            ? [entry.member]
            : [];
        const rawUnique = Array.isArray(entry.uniqueMember)
          ? entry.uniqueMember
          : entry.uniqueMember
            ? [entry.uniqueMember]
            : [];
        const rawUid = Array.isArray(entry.memberUid)
          ? entry.memberUid
          : entry.memberUid
            ? [entry.memberUid]
            : [];

        const allMemberValues = Array.from(
          new Set([...rawMembers, ...rawUnique, ...rawUid]),
        );
        const groupMemberUsernames: string[] = [];

        for (const m of allMemberValues) {
          const mStr = String(m || '').trim();
          if (!mStr) continue;

          let cleanUser = '';
          if (
            mStr.toLowerCase().includes('uid=') ||
            mStr.toLowerCase().includes('cn=')
          ) {
            cleanUser = this.getCleanUsername(mStr);
          } else {
            cleanUser = mStr.split(',')[0].trim();
          }

          if (cleanUser) {
            cleanUser = cleanUser.replace(/^["']|["']$/g, '');
            groupMemberUsernames.push(cleanUser);
            const lowerUser = cleanUser.toLowerCase();
            const currentList = userGroupsMap.get(lowerUser) || [];
            if (!currentList.includes(groupName)) {
              currentList.push(groupName);
            }
            userGroupsMap.set(lowerUser, currentList);
          }
        }

        groupsList.push({
          cn: groupName,
          memberCount: groupMemberUsernames.length,
          members: groupMemberUsernames,
        });
      }

      await client.unbind().catch(() => {});
      return { userGroupsMap, groupsList };
    } catch (err: any) {
      console.warn('[LDAP] Group search under ou=groups failed:', err.message);
    }

    // 2. Fallback: GraphQL groups
    try {
      const token = await this.authenticate(
        customUrl || config.serverUrl,
        config,
      );
      const query = `
        query GetGroups {
          groups {
            id
            displayName
          }
        }
      `;
      const res = await this.graphql(
        query,
        {},
        token,
        this.getNormalizedEndpoint(customUrl || config.serverUrl),
      );
      if (res?.groups) {
        for (const g of res.groups) {
          groupsList.push({
            cn: String(g.displayName || g.id),
            memberCount: 0,
            members: [],
          });
        }
      }
    } catch {
      // ignore
    }

    return { userGroupsMap, groupsList };
  }

  /**
   * Perform Native LDAP Protocol test connection (like Jellyfin)
   */
  public async testNativeLdapConnection(
    overrideConfig?: any,
  ): Promise<LLDAPStatus> {
    const config = overrideConfig
      ? { ...this.getConfig(), ...overrideConfig }
      : this.getConfig();
    const { peopleDn, groupsDn } = this.resolveLdapDns(config.baseDn);
    const bindDn = this.resolveBindDn(config.adminUser, config.baseDn);
    const { host, port, isSsl } = this.parseHostAndPort(
      config.nativeUrl || config.serverUrl,
      3890,
    );
    const ldapUrl = `${isSsl ? 'ldaps' : 'ldap'}://${host}:${port}`;
    const isPrivate = this.isPrivateNetwork(config.serverUrl);
    const isCloud = this.isCloudHosted();

    const client = new Client({
      url: ldapUrl,
      timeout: 6000,
      connectTimeout: 6000,
      strictDN: false,
      tlsOptions: { rejectUnauthorized: true },
    });

    try {
      await client.bind(bindDn, config.adminPassword || '');

      let userCount = 0;
      try {
        const { searchEntries } = await client.search(peopleDn, {
          scope: 'sub',
          filter: '(objectClass=*)',
          attributes: ['uid', 'mail', 'cn', 'displayName', 'entryDN'],
        });
        userCount = searchEntries.length;
      } catch {
        // ok if search permissions limited
      }

      // Also discover groups
      let groupCount = 0;
      let groupsFound: string[] = [];
      try {
        const { searchEntries: groupEntries } = await client.search(groupsDn, {
          scope: 'sub',
          filter: '(objectClass=*)',
          attributes: ['cn'],
        });
        groupCount = groupEntries.length;
        groupsFound = groupEntries
          .map((g) => String(g.cn || ''))
          .filter(Boolean);
      } catch {
        // ok
      }

      await client.unbind().catch(() => {});

      return {
        connected: true,
        protocol: 'ldap',
        serverUrl: config.serverUrl,
        endpointTested: ldapUrl,
        bindDnUsed: bindDn,
        userCount,
        groupCount,
        groupsFound,
        isPrivateLan: isPrivate,
        isCloudEnvironment: isCloud,
      };
    } catch (err: any) {
      await client.unbind().catch(() => {});
      throw err;
    }
  }

  /**
   * Get base HTTP URL (without /api/graphql)
   */
  public getBaseUrl(rawUrl?: string): string {
    const config = this.getConfig();
    let cleanUrl = (
      rawUrl ||
      config.serverUrl ||
      'http://localhost:17170'
    ).trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      cleanUrl = `http://${cleanUrl}`;
    }
    cleanUrl = cleanUrl.replace(/\/+$/, '');
    if (cleanUrl.endsWith('/api/graphql')) {
      cleanUrl = cleanUrl.slice(0, -'/api/graphql'.length);
    }
    if (cleanUrl.endsWith('/api')) {
      cleanUrl = cleanUrl.slice(0, -'/api'.length);
    }
    return cleanUrl.replace(/\/+$/, '');
  }

  /**
   * Normalize LLDAP URL to GraphQL endpoint
   */
  public getNormalizedEndpoint(rawUrl?: string): string {
    const baseUrl = this.getBaseUrl(rawUrl);
    return `${baseUrl}/api/graphql`;
  }

  /**
   * Perform GraphQL request to LLDAP
   */
  public async graphql(
    query: string,
    variables: Record<string, any> = {},
    customToken?: string,
    targetEndpoint?: string,
  ): Promise<any> {
    const endpoint = targetEndpoint || this.getNormalizedEndpoint();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    const authToken =
      customToken ||
      (this.token && Date.now() < this.tokenExpiry ? this.token : null);
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
      headers['Cookie'] = `lldap_token=${authToken}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      let errBody = '';
      try {
        errBody = await res.text();
      } catch {
        // ignore
      }
      throw new Error(
        `LLDAP HTTP error ${res.status}: ${res.statusText} ${errBody ? `(${errBody})` : ''}`,
      );
    }

    const data = await res.json();
    if (data.errors && data.errors.length > 0) {
      throw new Error(data.errors.map((e: any) => e.message).join(', '));
    }

    return data.data;
  }

  /**
   * Authenticate user against LLDAP HTTP REST Auth endpoint (/auth/simple/login)
   */
  public async loginToLldapHttp(
    username: string,
    password: string,
    rawUrl?: string,
  ): Promise<string> {
    const baseUrl = this.getBaseUrl(rawUrl);
    const cleanUser = this.getCleanUsername(username);

    const candidates = new Set([cleanUser, username.trim()]);
    for (const candidate of candidates) {
      const res = await fetch(`${baseUrl}/auth/simple/login`, {
        redirect: 'error',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ username: candidate, password }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 401) continue;
      if (!res.ok)
        throw new Error(`LLDAP authentication returned HTTP ${res.status}.`);
      const data = await res.json();
      const token =
        data?.token || data?.jwt || (typeof data === 'string' ? data : null);
      if (!token)
        throw new Error('LLDAP authentication did not return a token.');
      return String(token);
    }
    throw new Error('LLDAP rejected the sign-in credentials (HTTP 401).');
  }

  /**
   * Authenticate admin account via HTTP
   */
  public async authenticate(
    overrideUrl?: string,
    overrideConfig?: any,
  ): Promise<string> {
    const config = overrideConfig
      ? { ...this.getConfig(), ...overrideConfig }
      : this.getConfig();
    if (!config.adminUser || !config.adminPassword) {
      throw new Error(
        'LLDAP Admin Username and Password must be entered in settings.',
      );
    }

    const token = await this.loginToLldapHttp(
      config.adminUser,
      config.adminPassword,
      overrideUrl || config.serverUrl,
    );
    if (overrideConfig) return token;
    this.token = token;
    this.tokenExpiry = Date.now() + 1000 * 60 * 30; // 30 mins
    return token;
  }

  /**
   * Primary connection tester: Supports both Native LDAP (Jellyfin style) & HTTP GraphQL
   */
  public async testConnection(overrideConfig?: any): Promise<LLDAPStatus> {
    const config = overrideConfig
      ? { ...this.getConfig(), ...overrideConfig }
      : this.getConfig();
    const isExplicitLdap =
      config.serverUrl.startsWith('ldap://') ||
      config.serverUrl.startsWith('ldaps://');
    const isPrivate = this.isPrivateNetwork(config.serverUrl);
    const isCloud = this.isCloudHosted();

    // 1. If explicit ldap:// scheme or port 3890/389, test native LDAP first
    if (
      isExplicitLdap ||
      config.serverUrl.includes(':389') ||
      config.serverUrl.includes(':3890')
    ) {
      try {
        return await this.testNativeLdapConnection(config);
      } catch (ldapErr: any) {
        return {
          connected: false,
          serverUrl: config.serverUrl,
          protocol: 'ldap',
          endpointTested: config.serverUrl,
          bindDnUsed: this.resolveBindDn(config.adminUser, config.baseDn),
          error: ldapErr.message || 'LDAP Bind Failed',
          isPrivateLan: isPrivate,
          isCloudEnvironment: isCloud,
          diagnosticAdvice:
            isPrivate && isCloud
              ? `Private LAN IP Notice: "${config.serverUrl}" cannot be reached from the cloud sandbox. When you run this app locally on your PC ("npm run dev"), it connects directly to your home LAN.`
              : `LDAP Bind Error: Could not bind with DN "${this.resolveBindDn(config.adminUser, config.baseDn)}". Please check the password or Base DN.`,
        };
      }
    }

    // 2. Try Native LDAP first using the Jellyfin configuration
    try {
      const ldapResult = await this.testNativeLdapConnection(config);
      return ldapResult;
    } catch (ldapErr: any) {
      // 3. Fallback to HTTP Web API (/auth/simple/login)
      try {
        const token = await this.authenticate(config.serverUrl, config);
        let userCount = 0;
        try {
          const users = await this.listAllLdapUsers(token, config.serverUrl);
          userCount = users.length;
        } catch {
          // ok
        }
        return {
          connected: true,
          protocol: 'http',
          serverUrl: config.serverUrl,
          endpointTested: this.getNormalizedEndpoint(config.serverUrl),
          userCount,
          isPrivateLan: isPrivate,
          isCloudEnvironment: isCloud,
        };
      } catch (httpErr: any) {
        let diagnosticAdvice = '';
        if (isPrivate && isCloud) {
          diagnosticAdvice = `Notice: "${config.serverUrl}" is a private home LAN IP. The Google Cloud preview container cannot reach your home router directly. Run "npm run dev" locally on your PC to connect directly.`;
        } else {
          diagnosticAdvice = `Connection tried via both Native LDAP (${this.resolveBindDn(config.adminUser, config.baseDn)}) and HTTP Web API. If port ${config.serverUrl.split(':').pop() || '17170'} is your LDAP port (like Jellyfin), use ldap://${config.serverUrl.replace(/^[a-zA-Z]+:\/\//, '')}.`;
        }

        return {
          connected: false,
          serverUrl: config.serverUrl,
          endpointTested: config.serverUrl,
          bindDnUsed: this.resolveBindDn(config.adminUser, config.baseDn),
          error: `LDAP Bind failed (${ldapErr.message || 'error'}) and HTTP API failed (${httpErr.message})`,
          isPrivateLan: isPrivate,
          isCloudEnvironment: isCloud,
          diagnosticAdvice,
        };
      }
    }
  }

  /**
   * Verify User Credentials (supports both Native LDAP and GraphQL)
   */
  public async verifyUserCredentials(
    username: string,
    password: string,
  ): Promise<UserAccount | null> {
    const started = Date.now();
    const id = this.getCleanUsername(username).toLowerCase();
    const token = await this.loginToLldapHttp(id, password);
    const result = await this.graphql(
      'query MemberIdentity($id:String!) { user(userId:$id) { id uuid email displayName groups { id displayName } } }',
      { id },
      token,
    );
    if (result.user?.id?.toLowerCase() !== id) return null;
    const member = this.directoryMember(result.user, started);
    return storage.saveUser(member);
  }

  private directoryMember(u: LLDAPUserRecord, started: number): UserAccount {
    const id = u.id.toLowerCase();
    const existing = storage
      .getUsers()
      .find((m) => m.username.toLowerCase() === id);
    const email = u.email?.trim().toLowerCase();
    const legacy =
      u.attributes?.find((a) => a.name.toLowerCase() === 'discordid')
        ?.value?.[0] || existing?.legacyDiscordId;
    if (
      !email ||
      existing?.removalPending ||
      storage.isProvisioning(id) ||
      storage.removedSince(id, started) ||
      (existing?.directoryUuid && existing.directoryUuid !== u.uuid) ||
      (legacy &&
        (!/^\d{16,20}$/.test(legacy) ||
          (existing?.legacyDiscordId && existing.legacyDiscordId !== legacy) ||
          (existing?.discordVerified && existing.discordId !== legacy))) ||
      storage
        .getUsers()
        .some(
          (m) =>
            m.id !== existing?.id &&
            (m.email.toLowerCase() === email ||
              m.id.toLowerCase() === id ||
              (m.directoryUuid && m.directoryUuid === u.uuid) ||
              (legacy &&
                (m.legacyDiscordId === legacy ||
                  (m.discordVerified && m.discordId === legacy)))),
        )
    )
      throw Error('Directory identity conflict or account unavailable.');
    const config = this.getConfig();
    const groups = u.groups || [];
    const has = (key: string) =>
      groups.some(
        (g) =>
          String(g.id) === key ||
          g.displayName?.toLowerCase() === key.toLowerCase(),
      );
    const lifetime = has(config.lifetimeGroupId);
    const subscribed = lifetime || has(config.subscribersGroupId);
    const managed =
      existing &&
      (existing.managedAccess ||
        existing.stripeSubscriptionId ||
        existing.migrationEnd ||
        existing.currentPeriodEnd ||
        existing.subscriptionStatus === 'lifetime');
    const now = new Date().toISOString();
    return {
      ...existing,
      id: existing?.id || 'usr_' + id,
      username: id,
      email,
      displayName: u.displayName || id,
      directoryUuid: u.uuid,
      legacyDiscordId: legacy,
      isAdmin: has(config.adminGroupId),
      groups: groups.map((g) => g.displayName || String(g.id)),
      inLdapGroup: subscribed,
      subscriptionStatus: managed
        ? existing.subscriptionStatus
        : lifetime
          ? 'lifetime'
          : subscribed
            ? 'active'
            : 'inactive',
      subscriptionPlan: managed
        ? existing.subscriptionPlan
        : lifetime
          ? 'lifetime'
          : subscribed
            ? 'monthly'
            : 'none',
      hasDiscordRole: existing?.hasDiscordRole || false,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
  }

  public async listAllLdapUsers(
    customToken?: string,
    customUrl?: string,
  ): Promise<LLDAPUserRecord[]> {
    const token = customToken || (await this.authenticate(customUrl));
    const result = await this.graphql(
      'query DirectoryMembers { users { id uuid email displayName attributes { name value } groups { id displayName } } }',
      {},
      token,
      this.getNormalizedEndpoint(customUrl),
    );
    if (!Array.isArray(result?.users))
      throw Error('Directory member list unavailable.');
    return result.users;
  }

  public async syncAllUsersFromLdap(preview = false) {
    const started = Date.now();
    const rows = await this.listAllLdapUsers();
    const counts = new Map<string, number>();
    const keys = (u: LLDAPUserRecord) =>
      [
        u.id.toLowerCase(),
        u.email?.toLowerCase(),
        u.uuid,
        u.attributes?.find((a) => a.name === 'discordid')?.value?.[0],
      ].filter((k): k is string => !!k);
    for (const row of rows)
      for (const key of keys(row)) counts.set(key, (counts.get(key) || 0) + 1);
    const conflicts: string[] = [];
    let imported = 0,
      updated = 0;
    const groups = new Set<string>();
    for (const u of rows) {
      try {
        if (keys(u).some((k) => counts.get(k)! > 1)) throw Error();
        const member = this.directoryMember(u, started);
        if (storage.getUser(member.username)) updated++;
        else imported++;
        for (const g of member.groups || []) groups.add(g);
        if (!preview) storage.saveUser(member);
      } catch {
        conflicts.push(u.id);
      }
    }
    if (!preview)
      storage.addAuditLog(
        'SYNC',
        'Directory',
        `Imported ${imported}, updated ${updated}, skipped ${conflicts.length} conflicting identities.`,
      );
    return {
      imported,
      updated,
      conflicts,
      allGroupsDetected: [...groups],
      totalWithGroups: rows.filter((u) => u.groups?.length).length,
    };
  }

  public async createUser(
    username: string,
    email: string,
    displayName: string,
    legacyDiscordId?: string,
  ): Promise<void> {
    const token = await this.authenticate();
    const result = await this.graphql(
      `mutation RegisterMember($user: CreateUserInput!) {
        createUser(user: $user) { id }
      }`,
      {
        user: {
          id: username,
          email,
          displayName: displayName || username,
          ...(legacyDiscordId
            ? { attributes: [{ name: 'discordid', value: [legacyDiscordId] }] }
            : {}),
        },
      },
      token,
    );
    if (result?.createUser?.id !== username) {
      throw new Error('The directory did not confirm the new account ID.');
    }
  }

  public async updateMemberProfile(
    username: string,
    email: string,
    displayName: string,
    requireDirectory = false,
  ) {
    const token = await this.authenticate();
    try {
      const data = await this.graphql(
        `mutation UpdateProfile($id: String!, $email: String!, $name: String!) {
          updateUser(user: {id: $id, email: $email, displayName: $name}) { ok }
        }`,
        { id: username, email, name: displayName },
        token,
      );
      if (!data?.updateUser?.ok)
        throw new Error('Directory profile update was not confirmed.');
    } catch (error) {
      // Older local-only profiles can still be edited when the directory confirms their absence.
      if (
        requireDirectory ||
        !(await this.directoryMemberAbsent(username, token))
      )
        throw error;
    }
  }

  private async directoryMemberAbsent(username: string, token: string) {
    const result = await this.graphql(
      `query FindMember($id: String!) { users(filters: {eq: {field: "uid", value: $id}}) { id } }`,
      { id: username },
      token,
    );
    return Array.isArray(result?.users) && result.users.length === 0;
  }

  public async findMembers(
    field: 'uid' | 'mail' | 'discordid',
    value: string,
  ): Promise<
    {
      id: string;
      uuid: string;
      email: string;
      displayName: string;
      groups: { id: number; displayName: string }[];
    }[]
  > {
    const token = await this.authenticate();
    const result = await this.graphql(
      `query FindMembers($value: String!) { users(filters: {eq: {field: "${field}", value: $value}}) { id uuid email displayName groups { id displayName } } }`,
      { value },
      token,
    );
    if (!Array.isArray(result?.users))
      throw new Error('Directory lookup unavailable.');
    return result.users;
  }

  private passwordClient(config: LLDAPConfig) {
    const webUrl = new URL(this.getBaseUrl(config.serverUrl));
    const defaultUrl = webUrl.protocol === 'https:'
      ? `ldaps://${webUrl.hostname}:6360` : `ldap://${webUrl.hostname}:3890`;
    const url = config.nativeUrl || (/^ldaps?:\/\//i.test(config.serverUrl) ? config.serverUrl : defaultUrl);
    return new Client({ url, timeout: 6000, connectTimeout: 6000 });
  }

  public async checkPasswordConnection(config: LLDAPConfig) {
    const client = this.passwordClient(config);
    try {
      await client.bind(this.resolveBindDn(config.adminUser, config.baseDn), config.adminPassword);
      const { peopleDn } = this.resolveLdapDns(config.baseDn);
      const { searchEntries } = await client.search(peopleDn, {
        scope: 'sub', attributes: ['uid'],
        filter: new EqualityFilter({attribute: 'uid', value: this.getCleanUsername(config.adminUser)}),
      });
      if (!searchEntries.length) throw new Error('Missing people base');
    } finally {
      await client.unbind().catch(() => {});
    }
  }

  public async setMemberPassword(
    username: string,
    password: string,
    currentPassword?: string,
  ): Promise<void> {
    const config = this.getConfig();
    const client = this.passwordClient(config);
    const { peopleDn } = this.resolveLdapDns(config.baseDn);
    const userDn = `uid=${username},${peopleDn}`;

    try {
      await client.bind(
        currentPassword
          ? userDn
          : this.resolveBindDn(config.adminUser, config.baseDn),
        currentPassword || config.adminPassword,
      );
      await client.modify(
        userDn,
        new Change({
          operation: 'replace',
          modification: new Attribute({
            type: 'userPassword',
            values: [password],
          }),
        }),
      );
      await client.bind(userDn, password);
    } finally {
      await client.unbind().catch(() => {});
    }
  }

  private async resolveGroupId(group: string) {
    if (/^\d+$/.test(group)) return Number(group);
    const result = await this.graphql(
      'query GroupIds { groups { id displayName } }',
    );
    const entry = result.groups?.find(
      (g: { displayName: string }) =>
        g.displayName.toLowerCase() === group.toLowerCase(),
    );
    if (!entry) throw new Error('Directory group was not found.');
    return entry.id;
  }

  /**
   * Add user to LLDAP Group (Promotion)
   */
  public async addUserToGroup(
    username: string,
    groupId: string,
  ): Promise<boolean> {
    const config = this.getConfig();
    const cleanUsername = this.getCleanUsername(username);
    const { peopleDn, groupsDn } = this.resolveLdapDns(config.baseDn);
    const userDn = `uid=${cleanUsername},${peopleDn}`;
    const groupDn = `cn=${groupId},${groupsDn}`;
    const bindDn = this.resolveBindDn(config.adminUser, config.baseDn);

    // 1. Try Native LDAP modify
    try {
      const client = this.getLdapClient();
      await client.bind(bindDn, config.adminPassword || '');
      await client.modify(groupDn, [
        new Change({
          operation: 'add',
          modification: new Attribute({
            type: 'member',
            values: [userDn],
          }),
        }),
      ]);
      await client.unbind().catch(() => {});
      return true;
    } catch {
      // 2. Try GraphQL
      try {
        await this.authenticate();
        const query = `
          mutation AddUserToGroup($userId: String!, $groupId: Int!) {
            addUserToGroup(userId: $userId, groupId: $groupId) {
              ok
            }
          }
        `;
        const id = await this.resolveGroupId(groupId);
        const result = await this.graphql(query, {
          userId: cleanUsername,
          groupId: id,
        });
        return result?.addUserToGroup?.ok === true;
      } catch {
        return false;
      }
    }
  }

  /**
   * Remove user from LLDAP Group (Demotion)
   */
  public async removeUserFromGroup(
    username: string,
    groupId: string,
  ): Promise<boolean> {
    const config = this.getConfig();
    const cleanUsername = this.getCleanUsername(username);
    const { peopleDn, groupsDn } = this.resolveLdapDns(config.baseDn);
    const userDn = `uid=${cleanUsername},${peopleDn}`;
    const groupDn = `cn=${groupId},${groupsDn}`;
    const bindDn = this.resolveBindDn(config.adminUser, config.baseDn);

    // 1. Try Native LDAP modify
    try {
      const client = this.getLdapClient();
      await client.bind(bindDn, config.adminPassword || '');
      await client.modify(groupDn, [
        new Change({
          operation: 'delete',
          modification: new Attribute({
            type: 'member',
            values: [userDn],
          }),
        }),
      ]);
      await client.unbind().catch(() => {});
      return true;
    } catch {
      // 2. Try GraphQL
      try {
        await this.authenticate();
        const query = `
          mutation RemoveUserFromGroup($userId: String!, $groupId: Int!) {
            removeUserFromGroup(userId: $userId, groupId: $groupId) {
              ok
            }
          }
        `;
        const id = await this.resolveGroupId(groupId);
        const result = await this.graphql(query, {
          userId: cleanUsername,
          groupId: id,
        });
        return result?.removeUserFromGroup?.ok === true;
      } catch {
        return false;
      }
    }
  }

  /**
   * Bulk add multiple users to an LDAP group
   */
  public async bulkAddUsersToGroup(
    usernames: string[],
    groupId: string,
  ): Promise<{
    success: string[];
    failed: Array<{ user: string; error: string }>;
  }> {
    const config = this.getConfig();
    const { peopleDn, groupsDn } = this.resolveLdapDns(config.baseDn);
    const groupDn = `cn=${groupId},${groupsDn}`;
    const bindDn = this.resolveBindDn(config.adminUser, config.baseDn);

    const success: string[] = [];
    const failed: Array<{ user: string; error: string }> = [];

    try {
      const client = this.getLdapClient();
      await client.bind(bindDn, config.adminPassword || '');

      for (const u of usernames) {
        const cleanUser = this.getCleanUsername(u);
        const userDn = `uid=${cleanUser},${peopleDn}`;
        try {
          await client.modify(groupDn, [
            new Change({
              operation: 'add',
              modification: new Attribute({
                type: 'member',
                values: [userDn],
              }),
            }),
          ]);
          success.push(cleanUser);
        } catch (err: any) {
          const msg = (err.message || '').toLowerCase();
          if (
            msg.includes('exist') ||
            msg.includes('already') ||
            err.name?.includes('AlreadyExists') ||
            err.name?.includes('TypeOrValueExists')
          ) {
            success.push(cleanUser);
          } else {
            failed.push({
              user: cleanUser,
              error: err.message || 'Failed to add to group',
            });
          }
        }
      }

      await client.unbind().catch(() => {});
      return { success, failed };
    } catch {
      for (const u of usernames) {
        const ok = await this.addUserToGroup(u, groupId);
        if (ok) success.push(this.getCleanUsername(u));
        else failed.push({ user: u, error: 'Failed to add via fallback' });
      }
      return { success, failed };
    }
  }

  /**
   * Bulk remove multiple users from an LDAP group
   */
  public async bulkRemoveUsersFromGroup(
    usernames: string[],
    groupId: string,
  ): Promise<{
    success: string[];
    failed: Array<{ user: string; error: string }>;
  }> {
    const config = this.getConfig();
    const { peopleDn, groupsDn } = this.resolveLdapDns(config.baseDn);
    const groupDn = `cn=${groupId},${groupsDn}`;
    const bindDn = this.resolveBindDn(config.adminUser, config.baseDn);

    const success: string[] = [];
    const failed: Array<{ user: string; error: string }> = [];

    try {
      const client = this.getLdapClient();
      await client.bind(bindDn, config.adminPassword || '');

      for (const u of usernames) {
        const cleanUser = this.getCleanUsername(u);
        const userDn = `uid=${cleanUser},${peopleDn}`;
        try {
          await client.modify(groupDn, [
            new Change({
              operation: 'delete',
              modification: new Attribute({
                type: 'member',
                values: [userDn],
              }),
            }),
          ]);
          success.push(cleanUser);
        } catch (err: any) {
          const msg = (err.message || '').toLowerCase();
          if (
            msg.includes('no such') ||
            err.name?.includes('NoSuchAttribute')
          ) {
            success.push(cleanUser);
          } else {
            failed.push({
              user: cleanUser,
              error: err.message || 'Failed to remove from group',
            });
          }
        }
      }

      await client.unbind().catch(() => {});
      return { success, failed };
    } catch {
      for (const u of usernames) {
        const ok = await this.removeUserFromGroup(u, groupId);
        if (ok) success.push(this.getCleanUsername(u));
        else failed.push({ user: u, error: 'Failed to remove via fallback' });
      }
      return { success, failed };
    }
  }

  /**
   * Delete user from LLDAP
   */
  public async deleteUserFromLdap(username: string): Promise<boolean> {
    const token = await this.authenticate();
    try {
      const result = await this.graphql(
        `mutation DeleteMember($id: String!) { deleteUser(userId: $id) { ok } }`,
        { id: username },
        token,
      );
      if (result?.deleteUser?.ok) return true;
    } catch {
      // A previous deletion may already have removed the directory entry.
    }
    return this.directoryMemberAbsent(username, token);
  }

  /**
   * Trigger native password reset email via LLDAP
   */
  public async requestPasswordReset(
    username: string,
  ): Promise<{ success: boolean; message: string }> {
    const url =
      this.getBaseUrl() +
      '/auth/reset/step1/' +
      encodeURIComponent(this.getCleanUsername(username));
    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok)
      throw new Error('Password reset is unavailable. Please try again later.');
    return { success: true, message: 'Password reset requested.' };
  }
}

export const lldapService = new LLDAPService();
