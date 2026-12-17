import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { createHmac } from 'node:crypto';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('directory handoff, Discord registration, imports and membership adjustments', async (t) => {
  const dir = mkdtempSync(resolve('.membership-test-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  cpSync('server', join(dir, 'server'), { recursive: true });
  cpSync('server.ts', join(dir, 'server.ts'));
  mkdirSync(join(dir, 'dist'));
  cpSync('index.html', join(dir, 'dist/index.html'));
  mkdirSync(join(dir, 'src'));
  cpSync('src/plans.ts', join(dir, 'src/plans.ts'));
  cpSync('src/branding.ts', join(dir, 'src/branding.ts'));
  cpSync('src/memberApps.ts', join(dir, 'src/memberApps.ts'));
  Object.assign(process.env, {
    NODE_ENV: 'production',
    APP_URL: 'http://localhost',
    SLOTHFLIX_DATA_DIR: join(dir, 'data'),
    DISCORD_CLIENT_ID: 'client',
    DISCORD_CLIENT_SECRET: 'secret',
    DISCORD_GUILD_ID: 'guild',
    DISCORD_BOT_TOKEN: 'bot',
    LEGACY_SUBSCRIBER_ROLE_ID: 'paid',
    DISCORD_SUBSCRIBER_ROLE_ID: 'channels',
    SLOTHFLIX_BOT_SECRET: 'fixture-secret',
    LEGACY_ROLE_SYNC: 'true',
  });
  delete process.env.SLOTHFLIX_SETUP_PASSWORD;
  delete process.env.SLOTHFLIX_SETUP_PASSWORD_FILE;
  const load = (name) => import(pathToFileURL(join(dir, name)).href);
  const { createApp } = await load('server.ts');
  const { storage } = await load('server/storage.ts');
  const { lldapService: ldap } = await load('server/lldap.ts');
  const { stripeService: billing } = await load('server/stripe.ts');
  const { syncEngine } = await load('server/syncEngine.ts');
  const make = (id, group, discord) => ({
    id,
    uuid: 'uuid-' + id,
    email: id + '@example.test',
    displayName: id,
    groups: group ? [{ id: 1, displayName: group }] : [],
    attributes: discord ? [{ name: 'discordid', value: [discord] }] : [],
  });
  const legacy = '123456789012345678',
    other = '223456789012345678',
    newId = '323456789012345678';
  const rows = [
    make('boss', 'lldap_admin'),
    make('life', 'lifetime'),
    make('imported', 'subscribers', legacy),
  ];
  ldap.loginToLldapHttp = async (id, p) => {
    if (p !== 'fixture-password' || !rows.find((r) => r.id === id))
      throw Error();
    return id;
  };
  ldap.authenticate = async () => 'service';
  ldap.graphql = async (q, args) =>
    q.includes('DirectoryMembers')
      ? { users: structuredClone(rows) }
      : { user: structuredClone(rows.find((r) => r.id === args.id)) };
  ldap.findMembers = async (field, v) =>
    structuredClone(
      rows.filter((r) =>
        field === 'uid'
          ? r.id === v
          : field === 'mail'
            ? r.email === v
            : r.attributes.some((a) => a.value.includes(v)),
      ),
    );
  ldap.createUser = async (id, email, displayName, discord) => {
    const u = make(id, '', discord);
    rows.push({ ...u, email, displayName });
  };
  ldap.setMemberPassword = async () => {};
  ldap.updateMemberProfile = async (id, email, displayName) =>
    Object.assign(
      rows.find((r) => r.id === id),
      { email, displayName },
    );
  ldap.addUserToGroup = async (id, g) => {
    rows.find((r) => r.id === id).groups.push({ id: 3, displayName: g });
    return true;
  };
  ldap.removeUserFromGroup = async (id, g) => {
    const u = rows.find((r) => r.id === id);
    u.groups = u.groups.filter((v) => v.displayName !== g);
    return true;
  };
  ldap.deleteUserFromLdap = async (id) => {
    rows.splice(
      rows.findIndex((r) => r.id === id),
      1,
    );
    return true;
  };
  const real = globalThis.fetch;
  let discordIdentity = legacy,
    role = 'paid';
  let oauthFailure = null;
  let removalStatus = 204;
  let removalNetworkFailure = false;
  let lookupStatus = 200;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/oauth2/token')) {
      assert.equal(options.body.get('client_id'), 'saved-client');
      assert.equal(options.body.get('client_secret'), 'saved-oauth-secret');
      if (oauthFailure) return Response.json({
        error: oauthFailure.error,
        error_description: 'provider response containing saved-oauth-secret and authorization code',
      }, { status: oauthFailure.status });
      return Response.json({ access_token: 'token' });
    }
    if (url.endsWith('/guilds/guild/roles')) return Response.json([
      {id:'guild',name:'@everyone'}, {id:'managed',name:'Integration',managed:true},
      {id:'channels',name:'Subscribers'}, {id:'life-channel',name:'Lifetime'},
    ]);
    if (url.endsWith('/users/@me'))
      return Response.json({ id: discordIdentity, username: 'discord-member' });
    if (url.includes('/roles/')) {
      if (options.method === 'DELETE') {
        if (removalNetworkFailure) throw Error('network detail containing saved-oauth-secret');
        return new Response(null, { status: removalStatus });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes('/members/')) return Response.json({ roles: [role] }, { status: lookupStatus });
    throw Error('Unexpected provider request');
  };
  t.after(() => {
    globalThis.fetch = real;
  });
  const app = await createApp();
  const web = await new Promise((ok) => {
    const s = app.listen(0, '127.0.0.1', () => ok(s));
  });
  t.after(() => new Promise((ok) => web.close(ok)));
  const origin = 'http://127.0.0.1:' + web.address().port;
  async function request(
    endpoint,
    body,
    cookie = '',
    method = body ? 'POST' : 'GET',
  ) {
    const r = await real(origin + '/api/' + endpoint, {
      method,
      redirect: 'manual',
      headers: { cookie, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = r.headers.get('content-type')?.includes('json')
      ? await r.json()
      : await r.text();
    return {
      status: r.status,
      data,
      location: r.headers.get('location'),
      // Sessions clear the legacy cookie before setting the generic one;
      // take the first cookie with a value, not the empty clear.
      cookie: r.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .find((value) => value.slice(value.indexOf('=') + 1)),
    };
  }
  const generated = join(dir, 'data', 'setup-password'),
    password = readFileSync(generated, 'utf8');
  const unlock = await request('admin/setup/unlock', { password });
  assert.equal(unlock.status, 200);
  assert.equal((await request('admin/users', null, unlock.cookie)).status, 401);
  assert.equal(
    (
      await request(
        'admin/setup/confirm',
        { username: 'life', password: 'fixture-password' },
        unlock.cookie,
      )
    ).status,
    403,
  );
  const candidate = {
    username: 'boss',
    password: 'fixture-password',
    lldap: {
      serverUrl: 'http://directory.test:17170',
      nativeUrl: 'ldap://directory.test:3890',
      baseDn: 'dc=example,dc=com',
      adminGroupId: 'lldap_admin',
    },
  };
  assert.equal((await request('admin/setup/test', candidate)).status, 401);
  const beforeTest = structuredClone(storage.getSettings());
  ldap.checkPasswordConnection = async (config) => {
    assert.equal(config.adminUser, candidate.username);
    assert.equal(config.adminPassword, candidate.password);
    assert.equal(config.nativeUrl, candidate.lldap.nativeUrl);
    throw Object.assign(new Error('private provider response'), {
      code: 'ECONNREFUSED',
    });
  };
  const nativeFailed = await request(
    'admin/setup/test',
    candidate,
    unlock.cookie,
  );
  assert.deepEqual(
    nativeFailed.data.checks.map((v) => v.status),
    ['passed', 'passed', 'failed'],
  );
  assert.match(nativeFailed.data.checks[2].message, /refused/);
  ldap.checkPasswordConnection = async () => {};
  const wrong = await request(
    'admin/setup/test',
    { ...candidate, password: 'incorrect' },
    unlock.cookie,
  );
  assert.deepEqual(
    wrong.data.checks.map((v) => v.status),
    ['failed', 'skipped', 'passed'],
  );
  const tested = await request('admin/setup/test', candidate, unlock.cookie);
  assert.deepEqual(
    tested.data.checks.map((v) => v.status),
    ['passed', 'passed', 'passed'],
  );
  assert.ok(!JSON.stringify(tested.data).includes('fixture-password'));
  assert.deepEqual(storage.getSettings(), beforeTest);
  assert.equal((await request('admin/users', null, unlock.cookie)).status, 401);
  const session = await request(
    'admin/setup/confirm',
    candidate,
    unlock.cookie,
  );
  assert.equal(session.status, 200);
  assert.equal(storage.getSettings().lldap.adminUser, candidate.username);
  assert.equal(storage.getSettings().lldap.adminPassword, candidate.password);
  assert.equal(existsSync(generated), false);
  const admin = session.cookie;
  assert.equal((await request('admin/setup/unlock', { password })).status, 401);
  assert.equal(
    (
      await request(
        'admin/setup/confirm',
        { username: 'boss', password: 'fixture-password' },
        unlock.cookie,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await request('admin/login', {
        username: 'boss',
        password: 'fixture-password',
      })
    ).status,
    200,
  );
  const a = (endpoint, data) => request('admin/' + endpoint, data, admin);
  assert.equal((await request('public-config')).data.memberApps, null);
  const configuredApps = {
    emby: { enabled: true, url: 'https://emby.example.test' },
    jellyfin: { enabled: false, url: 'https://jellyfin.example.test', setupUrl: 'https://mobile.jellyfin.example.test' },
    plex: { enabled: true, url: 'https://plex.example.test' },
    discordInviteUrl: 'https://discord.gg/example',
  };
  const appSettings = await a('settings', { memberApps: configuredApps });
  assert.equal(appSettings.status, 200);
  // setupUrl is a legacy field: accepted on save, dropped from the
  // normalized settings that come back.
  assert.deepEqual(appSettings.data.settings.memberApps, {
    emby: configuredApps.emby,
    jellyfin: { enabled: false, url: configuredApps.jellyfin.url },
    plex: configuredApps.plex,
    discordInviteUrl: configuredApps.discordInviteUrl,
  });
  assert.equal((await request('public-config')).data.memberApps, null);
  assert.equal((await a('settings', { memberApps: { jellyfin: { enabled: true } } })).status, 200);
  assert.equal(storage.getSettings().memberApps.emby.enabled, true);
  assert.equal(storage.getSettings().memberApps.jellyfin.enabled, true);
  assert.equal(storage.getSettings().memberApps.plex.enabled, true);
  const unsafeApps = await a('settings', { memberApps: { emby: { url: 'javascript:alert(1)' } } });
  assert.equal(unsafeApps.status, 400);
  assert.equal(storage.getSettings().memberApps.emby.url, configuredApps.emby.url);
  assert.equal((await a('settings', { memberApps: configuredApps })).status, 200);
  const originalBillingSettings = structuredClone(storage.getSettings().stripe);
  const initialBilling = (await a('settings')).data.settings;
  assert.deepEqual(initialBilling.stripeStatus, { hasSecretKey: false, hasWebhookSecret: false });
  const secretKey = 'sk_test_saved-fixture';
  const webhookSecret = 'whsec_saved-fixture';
  const configuredBilling = (await a('settings', { stripe: { secretKey, webhookSecret } })).data.settings;
  assert.deepEqual(configuredBilling.stripeStatus, { hasSecretKey: true, hasWebhookSecret: true });
  assert.equal(configuredBilling.stripe.secretKey, '');
  assert.equal(configuredBilling.stripe.webhookSecret, '');
  assert.ok(!JSON.stringify(configuredBilling).includes(secretKey));
  assert.ok(!JSON.stringify(configuredBilling).includes(webhookSecret));
  // Re-posting the safe settings view round-trips (read-only fields
  // such as memberAppLibrary scanStatus/hasCredential/stats are ignored).
  assert.equal((await a('settings', configuredBilling)).status, 200);
  const reloadedBilling = (await a('settings')).data.settings;
  assert.deepEqual(reloadedBilling.stripeStatus, { hasSecretKey: true, hasWebhookSecret: true });
  assert.equal(storage.getSettings().stripe.secretKey, secretKey);
  assert.equal(storage.getSettings().stripe.webhookSecret, webhookSecret);
  const originalStripeClient = billing.getStripeClient;
  billing.getStripeClient = () => ({ balance: { retrieve: async () => ({ available: [] }) } });
  assert.equal((await a('stripe/test', {})).data.connected, true);
  billing.getStripeClient = originalStripeClient;
  storage.updateSettings({ stripe: originalBillingSettings });
  assert.equal(
    (
      await a('settings', {
        bootstrapAdmin: { passwordHash: 'fake', completed: false },
      })
    ).data.settings.bootstrapAdmin.completed,
    true,
  );
  assert.equal((await request('public-config')).data.discordEnabled,true);
  delete process.env.DISCORD_CLIENT_ID;
  delete process.env.DISCORD_CLIENT_SECRET;
  const unconfigured = (await request('public-config')).data;
  assert.equal(unconfigured.discordOffered,true);
  assert.equal(unconfigured.discordEnabled,false);
  const roleChoices = (await a('discord-roles')).data.roles;
  assert.deepEqual(roleChoices.map(r=>r.name),['Subscribers','Lifetime']);
  const saved = (await a('settings',{ discord:{ clientId:'saved-client',clientSecret:'saved-oauth-secret',subscriberRoleId:roleChoices[0].id,lifetimeRoleId:roleChoices[1].id } })).data.settings;
  assert.deepEqual(saved.discordLinking.problems,[]);
  assert.equal(saved.discordLinking.callbackUrl,'http://localhost/api/discord/callback');
  assert.equal(saved.discord.clientSecret,'');
  assert.ok(!JSON.stringify(saved).includes('saved-oauth-secret'));
  assert.equal((await a('settings',saved)).status,200);
  assert.equal(storage.getSettings().discord.clientSecret,'saved-oauth-secret');
  assert.equal(storage.getSettings().discord.lifetimeRoleId,'life-channel');
  assert.equal((await request('public-config')).data.discordEnabled,true);
  const branding={name:'Test brand',mode:'text',icon:'moon',bannerMode:'text',bannerText:'Test banner',tagline:'Monthly membership'};
  const brandSave=await a('settings',{branding});
  assert.equal(brandSave.status,200);
  assert.equal((await request('public-config')).data.branding.name,'Test brand');
  assert.equal((await a('settings',{branding:{favicon:'data:image/png;base64,bm90LXBuZw=='}})).status,400);
  assert.equal(storage.getSettings().branding.icon,'moon');
  assert.equal((await a('settings',{branding:{embedTitle:'Join Test brand',embedDescription:'Plans, access & community.'}})).status,200);
  assert.equal((await a('settings',{branding:{embedTitle:'x'.repeat(101)}})).status,400);
  assert.equal((await a('settings',{branding:{embedDescription:42}})).status,400);
  for (const path of ['/', '/index.html', '/account?ticket=private-ticket']) {
    const response = await real(origin + path, {headers:{'user-agent':'Discordbot/2.0'}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const html = await response.text();
    assert.ok(html.includes('<title>Join Test brand</title>'));
    assert.match(html,/property="og:type" content="rich"/);
    assert.match(html,/Plans, access &amp; community./);
    assert.match(html,/id="discord:component-embed"/);
    assert.doesNotMatch(html,/private-ticket/);
  }
  const png=await sharp({create:{width:600,height:100,channels:4,background:'#8000ff'}}).png().toBuffer();
  const imageData='data:image/png;base64,'+png.toString('base64');
  assert.equal((await a('settings',{branding:{mode:'image',logo:imageData,favicon:imageData}})).status,200);
  const brandedHtml=await (await real(origin+'/')).text();
  assert.ok(brandedHtml.includes('api/branding/share/logo.png'));
  for (const kind of ['logo','icon']) {
    const imageResponse=await real(origin+'/api/branding/share/'+kind+'.png');
    assert.equal(imageResponse.status,200);
    assert.equal(imageResponse.headers.get('content-type'),'image/png');
    const image=await sharp(Buffer.from(await imageResponse.arrayBuffer())).metadata();
    assert.equal(image.width,kind==='logo'?480:64);
    assert.equal(image.height,kind==='logo'?160:64);
  }
  assert.equal((await real(origin+'/api/branding/share/missing.png')).status,404);
  assert.equal((await request('public-config')).data.discordInviteUrl, configuredApps.discordInviteUrl);
  assert.equal((await a('settings',{memberApps:{discordInviteUrl:'javascript:alert(1)'}})).status,400);
  assert.equal((await a('settings',{memberApps:{discordInviteUrl:'https://discord.gg/updated'}})).status,200);
  assert.equal((await request('public-config')).data.discordInviteUrl,'https://discord.gg/updated');
  assert.equal((await a('settings',{memberApps:{emby:{url:'https://updated.example.org'}}})).status,200);
  assert.equal(storage.getSettings().memberApps.discordInviteUrl,'https://discord.gg/updated');
  await a('settings',{memberApps:configuredApps});
  assert.equal((await a('lldap/import?preview=1', {})).data.imported, 3);
  assert.equal(storage.getUsers().length, 0);
  await a('lldap/import', {});
  assert.equal(storage.getUser('life').subscriptionStatus, 'lifetime');
  assert.equal(storage.getUser('imported').legacyDiscordId, legacy);
  rows.push(make('collision', 'lifetime', legacy));
  assert.deepEqual((await a('lldap/import?preview=1', {})).data.conflicts, [
    'imported',
    'collision',
  ]);
  rows.pop();
  const member = await request('user/login', {
    usernameOrEmail: 'imported',
    password: 'fixture-password',
  });
  const userId = member.data.user.id;
  const memberConfig = (await request('public-config', null, member.cookie)).data.memberApps;
  assert.equal(memberConfig.emby.url, configuredApps.emby.url);
  assert.equal(memberConfig.plex.enabled, true);
  assert.equal(memberConfig.jellyfin.enabled, false);
  assert.equal(memberConfig.jellyfin.url, '');
  assert.equal('setupUrl' in memberConfig.jellyfin, false);
  assert.equal(memberConfig.discordInviteUrl, configuredApps.discordInviteUrl);

  async function verifyLink(identity) {
    const start = await request(
      'user/link-discord',
      { userId, discordId: other },
      member.cookie,
    );
    assert.equal(new URL(start.data.url).searchParams.get('client_id'), 'saved-client');
    const state = new URL(start.data.url).searchParams.get('state');
    discordIdentity = identity;
    return request(
      'discord/callback?code=fixture&state=' + state,
      null,
      member.cookie + '; ' + start.cookie,
    );
  }
  assert.equal((await verifyLink(other)).status, 409);
  assert.equal((await verifyLink(legacy)).status, 302);
  assert.equal(storage.getUser(userId).discordVerified, true);
  for (const failure of [
    { status: 401, error: 'invalid_client', message: /client ID or client secret was rejected/ },
    { status: 400, error: 'invalid_grant', message: /authorization code may be expired, already used/ },
    { status: 400, error: 'redirect_uri_mismatch', message: /callback URL/ },
    { status: 429, error: 'slow_down', message: /rate limiting/ },
    { status: 502, error: 'unexpected', message: /HTTP 502/ },
  ]) {
    oauthFailure = failure;
    const rejected = await verifyLink(legacy);
    assert.equal(rejected.status, 409);
    assert.match(rejected.data, failure.message);
    assert.ok(!rejected.data.includes('saved-oauth-secret'));
    assert.equal(storage.getUser(userId).discordVerified, true);
  }
  oauthFailure = null;
  for (const [status, message] of [
    [401, /bot token/], [403, /Manage Roles/], [429, /rate limiting/], [502, /HTTP 502/],
  ]) {
    removalStatus = status;
    const rejected = await request('user/unlink-discord', { userId }, member.cookie);
    assert.equal(rejected.status, 500);
    assert.match(rejected.data.error, message);
    assert.equal(storage.getUser(userId).discordVerified, true);
    assert.equal(storage.getUser(userId).discordId, legacy);
  }
  removalNetworkFailure = true;
  const unreachable = await request('user/unlink-discord', { userId }, member.cookie);
  assert.equal(unreachable.status, 500);
  assert.match(unreachable.data.error, /could not be reached/);
  assert.ok(!unreachable.data.error.includes('saved-oauth-secret'));
  assert.equal(storage.getUser(userId).discordVerified, true);
  removalNetworkFailure = false;
  removalStatus = 404;
  assert.equal((await request('user/unlink-discord', { userId }, member.cookie)).status, 200);
  assert.equal(storage.getUser(userId).discordVerified, false);
  assert.equal(storage.getUser(userId).discordId, undefined);
  removalStatus = 204;
  assert.equal((await verifyLink(legacy)).status, 302);
  await a('adjustments/orders', {
    records: legacy + ',order_1',
    confirm: true,
  });
  assert.equal(
    (await request('user/billing-details', { userId }, member.cookie)).data
      .kind,
    'upgradechat',
  );
  assert.equal(
    (
      await request(
        'user/subscribe',
        { userId, plan: 'monthly' },
        member.cookie,
      )
    ).status,
    500,
  );
  function ticket(id) {
    const payload = id + '.' + (Math.floor(Date.now() / 1000) + 300);
    return (
      payload +
      '.' +
      createHmac('sha256', process.env.SLOTHFLIX_BOT_SECRET)
        .update(payload)
        .digest('hex')
    );
  }
  async function register(identity) {
    const start = await request('discord/register?ticket=' + ticket(newId));
    discordIdentity = identity;
    const state = new URL(start.location).searchParams.get('state');
    return request(
      'discord/callback?code=fixture&state=' + state,
      null,
      start.cookie,
    );
  }
  for (const [status, message] of [[401, /bot token/], [403, /installed in that server/], [429, /rate limiting/]]) {
    lookupStatus = status;
    const rejected = await register(newId);
    assert.equal(rejected.status, 409);
    assert.match(rejected.data, message);
  }
  lookupStatus = 200;
  assert.equal((await register(other)).status, 409);
  role = 'channels';
  assert.equal((await register(newId)).status, 409);
  role = 'paid';
  const verified = await register(newId);
  assert.equal(verified.status, 302);
  const claim = await request(
    'signup/legacy',
    { email: 'brandnew@example.test' },
    verified.cookie,
  );
  assert.equal(claim.status, 200);
  const cookies = verified.cookie + '; ' + claim.cookie;
  role = 'channels';
  assert.equal(
    (
      await request(
        'signup/finish',
        { username: 'brandnew', password: 'some-password' },
        cookies,
      )
    ).status,
    403,
  );
  role = 'paid';
  const created = await request(
    'signup/finish',
    { username: 'brandnew', password: 'some-password' },
    cookies,
  );
  assert.equal(created.status, 201);
  assert.equal(created.data.user.legacyDiscordId, newId);
  assert.equal((await register(newId)).status, 409);
  const preview = await a('adjustments/preview', {
    kind: 'migration',
    selection: 'lifetime',
    end: new Date(Date.now() + 864000000).toISOString(),
    reason: 'Test conversion',
  });
  assert.equal(preview.data.rows.length, 1);
  assert.equal(storage.getUser('life').migrationEnd, undefined);
  assert.equal(
    (await a('adjustments/apply', { id: preview.data.id })).data.rows[0].done,
    true,
  );
  const cutoff = storage.getUser('life').migrationEnd;
  const credit = await a('adjustments/preview', {
    kind: 'credit',
    days: 5,
    ids: ['usr_life'],
    reason: 'Test credit',
  });
  for (let n = 0; n < 2; n++)
    assert.equal(
      (await a('adjustments/apply', { id: credit.data.id })).data.rows[0].done,
      true,
    );
  assert.equal(
    Date.parse(storage.getUser('life').migrationEnd),
    Date.parse(cutoff) + 5 * 86400000,
  );
  assert.equal(storage.getUser('life').stripeSubscriptionId, undefined);
  storage.saveUser({
    ...storage.getUser('life'),
    migrationEnd: new Date(0).toISOString(),
  });
  await syncEngine.reconcileAll();
  assert.equal(storage.getUser('life').subscriptionStatus, 'inactive');
  await a('lldap/import', {});
  assert.equal(storage.getUser('life').subscriptionStatus, 'inactive');
  const client = {
    coupons: { create: async () => ({ id: 'coupon' }) },
    customers: { list: async function* () {} },
    subscriptions: {},
  };
  billing.getStripeClient = () => client;
  const discount = await a('adjustments/preview', {
    kind: 'discount',
    ids: ['usr_life'],
    percent: 25,
    months: 0,
    reason: 'Test discount',
  });
  assert.equal(
    (await a('adjustments/apply', { id: discount.data.id })).data.rows[0].done,
    true,
  );
  assert.equal(storage.getUser('life').pendingDiscount.percent, 25);
  storage.updateSettings({
    stripe: { ...storage.getSettings().stripe, webhookSecret: 'mock' },
  });
  let checkout;
  client.checkout = {
    sessions: {
      create: async (data) => {
        checkout = data;
        return { id: 'session', url: 'https://example.test/checkout' };
      },
    },
  };
  await billing.createCheckoutSession(
    'usr_life',
    'monthly',
    'http://localhost',
  );
  assert.equal(checkout.discounts[0].coupon, 'coupon');
  assert.equal(checkout.mode, 'subscription');
  const sub = {
    id: 'sub_test',
    status: 'active',
    metadata: {},
    discounts: [],
    items: {
      data: [{ current_period_end: Math.floor(Date.now() / 1000) + 86400 }],
    },
  };
  const updates = [];
  client.subscriptions = {
    retrieve: async () => structuredClone(sub),
    update: async (id, update, opts) => {
      assert.equal(id, sub.id);
      assert.ok(opts.idempotencyKey);
      updates.push(update);
      Object.assign(sub, update);
      if (update.trial_end)
        sub.items.data[0].current_period_end = update.trial_end;
      return structuredClone(sub);
    },
  };
  storage.saveUser({
    ...storage.getUser('life'),
    pendingCheckoutId: undefined,
    stripeSubscriptionId: sub.id,
    subscriptionStatus: 'active',
    migrationEnd: undefined,
  });
  const paidCredit = await a('adjustments/preview', {
    kind: 'credit',
    ids: ['usr_life'],
    days: 10,
    reason: 'Extend next billing',
  });
  const expected = sub.items.data[0].current_period_end + 864000;
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await a('adjustments/apply', { id: paidCredit.data.id })).data.rows[0]
        .done,
      true,
    );
  assert.equal(updates.length, 1);
  assert.equal(updates[0].trial_end, expected);
  assert.equal(updates[0].proration_behavior, 'none');
  assert.equal(
    storage.getUser('life').currentPeriodEnd,
    new Date(expected * 1000).toISOString(),
  );
  const paidDiscount = await a('adjustments/preview', {
    kind: 'discount',
    ids: ['usr_life'],
    percent: 30,
    months: -1,
    reason: 'Recurring discount',
  });
  assert.equal(
    (await a('adjustments/apply', { id: paidDiscount.data.id })).data.rows[0]
      .done,
    true,
  );
  assert.equal(updates[1].discounts[0].coupon, 'coupon');
  storage.updateSettings({
    stripe: { ...storage.getSettings().stripe, directMode: true },
  });
  billing.getStripeClient = () => null;
  const deletion = await request(
    'admin/users/' + created.data.user.id,
    null,
    admin,
    'DELETE',
  );
  assert.equal(deletion.status, 200);
  assert.equal(storage.getUser('brandnew'), undefined);
  assert.ok(!rows.find((r) => r.id === 'brandnew'));
  const out = execFileSync(
    process.execPath,
    [join(dir, 'server', 'recover.mjs')],
    { encoding: 'utf8' },
  );
  const recovery = out.trim().split(' ').at(-1);
  assert.equal(
    (await request('admin/setup/unlock', { password: recovery })).status,
    200,
  );
  assert.equal(
    (await request('admin/setup/unlock', { password: recovery })).status,
    401,
  );
});
