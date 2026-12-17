import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Stripe from 'stripe';

// Run the production routes against a fresh database, with billing, email and LLDAP isolated.
test('paid signup, recovery, profile and credential changes', async (t) => {
  const base = mkdtempSync(resolve('.membership-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  cpSync('server', join(base, 'server'), { recursive: true });
  cpSync('server.ts', join(base, 'server.ts'));
  mkdirSync(join(base, 'src'));
  cpSync('src/plans.ts', join(base, 'src/plans.ts'));
  cpSync('src/branding.ts', join(base, 'src/branding.ts'));
  cpSync('src/memberApps.ts', join(base, 'src/memberApps.ts'));
  Object.assign(process.env, {
    APP_URL: 'http://localhost',
    NODE_ENV: 'production',
    RESEND_API_KEY: 'fixture',
    SIGNUP_EMAIL_FROM: 'test@example.test',
  });
  const load = (p) => import(pathToFileURL(join(base, p)).href);
  const { storage } = await load('server/storage.ts');
  const { stripeService } = await load('server/stripe.ts');
  const { lldapService: directory } = await load('server/lldap.ts');
  const { createApp } = await load('server.ts');
  storage.saveUser({id:'fixture-alex',username:'alex',email:'alex@example.test',createdAt:'fixture'});
  const members = new Map();
  const payments = [];
  const messages = [];
  let failPassword = true;
  const secret = 'fixture-signing-key';
  const stripe = new Stripe('sk_test_fixture');
  stripeService.getStripeClient = () => ({
    webhooks: stripe.webhooks,
    customers: {
      create: async (args) => ({ id: 'cus_fixture', email: args.email }),
      list: async function* () {},
    },
    subscriptions: {
      list: async function* () {},
    },
    checkout: {
      sessions: {
        create: async (args) => {
          const session = {
            ...args,
            id: 'cs_' + payments.length,
            url: 'https://checkout.example.test/' + payments.length,
            status: 'open',
            payment_status: 'unpaid',
            customer_details: { email },
            customer: 'cus_fixture',
            amount_total: args.line_items[0].price_data.unit_amount,
            currency: args.line_items[0].price_data.currency,
          };
          payments.push(session);
          return session;
        },
        retrieve: async (id) => payments.find((s) => s.id === id),
        expire: async (id) => {
          payments.find((s) => s.id === id).status = 'expired';
        },
      },
    },
  });
  directory.findMembers = async (field, value) =>
    [...members.values()].filter(
      (m) => (field === 'uid' ? m.id : m.email) === value,
    );
  directory.createUser = async (id, email, displayName) => {
    assert.ok(!members.has(id));
    members.set(id, { id, email, displayName, uuid: 'uuid-' + id, groups: [] });
  };
  directory.updateMemberProfile = async (id, email, displayName) =>
    Object.assign(members.get(id), { email, displayName });
  directory.setMemberPassword = async (id, password, current) => {
    if (failPassword) {
      failPassword = false;
      throw Error('temporary failure');
    }
    if (current) assert.equal(current, members.get(id).password);
    members.get(id).password = password;
  };
  directory.addUserToGroup = async (id, group) => {
    members.get(id).groups.push({ id: 3, displayName: group });
    return true;
  };
  directory.loginToLldapHttp = async (id, password) => {
    if (members.get(id)?.password !== password)
      throw Error('LLDAP rejected the sign-in credentials (HTTP 401).');
    return 'self-' + id;
  };
  directory.authenticate = async () => 'fixture-admin';
  directory.graphql = async (query, vars, token) => {
    if (query.includes('mutation')) {
      assert.equal(token, 'self-' + vars.user.id);
      Object.assign(members.get(vars.user.id), vars.user);
      if(vars.user.removeAttributes?.includes('avatar'))delete members.get(vars.user.id).avatar;
      return { updateUser: { ok: true } };
    }
    return { user: members.get(vars.id) };
  };
  directory.verifyUserCredentials = async (name, password) =>
    members.get(name)?.password === password ? storage.getUser(name) : null;
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = async (url, options) => {
    if (url === 'https://api.resend.com/emails') {
      messages.push(JSON.parse(options.body));
      return new Response('{}', { status: 200 });
    }
    throw Error('Unexpected external request');
  };
  const app = await createApp();
  const server = await new Promise((resolve) => {
    const http = app.listen(0, '127.0.0.1', () => resolve(http));
  });
  t.after(() => new Promise((done) => server.close(done)));
  const url = 'http://127.0.0.1:' + server.address().port;
  async function post(endpoint, payload, cookie = '', headers = {}) {
    const response = await realFetch(url + '/api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie, ...headers },
      body: JSON.stringify(payload),
    });
    return {
      status: response.status,
      body: await response.json(),
      // Sessions/checkout clear the legacy cookie before setting the
      // generic one; take the first cookie with a value, not the clear.
      cookie: response.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .find((value) => value.slice(value.indexOf('=') + 1)),
    };
  }
  const email = 'member@example.test',
    plan = 'quarterly',
    username = 'newmember',
    password = 'my-first-pass';
  assert.equal((await post('user/register', { username, email })).status, 402);
  assert.equal((await post('signup/checkout', { email, plan })).status, 503);
  storage.updateSettings({
    stripe: {
      ...storage.getSettings().stripe,
      directMode: false,
      secretKey: 'sk_test_fixture',
      webhookSecret: secret,
    },
  });
  const first = await post('signup/checkout', { email, plan });
  assert.equal(first.status, 200);
  assert.equal(
    (await post('signup/checkout', { email, plan }, first.cookie)).body.url,
    first.body.url,
  );
  assert.equal((await post('signup/checkout', { email, plan })).status, 409);
  const session = payments[0];
  assert.equal(session.amount_total, 4999);
  assert.equal(session.line_items[0].price_data.recurring.interval_count, 3);
  const token = session.success_url.split('#setup=')[1];
  assert.equal((await post('signup/exchange', { token })).status, 409);
  assert.equal(
    (await post('signup/finish', { username, password })).status,
    410,
  );
  assert.equal(members.size, 0);
  const now = Math.floor(Date.now() / 1000);
  Object.assign(session, {
    status: 'complete',
    payment_status: 'paid',
    subscription: {
      status: 'active',
      id: 'sub_fixture',
      start_date: now,
      items: { data: [{ current_period_end: now + 86400 }] },
      latest_invoice: {
        status: 'paid',
        amount_paid: 4999,
        currency: 'usd',
        status_transitions: { paid_at: now },
      },
    },
  });
  const event = {
    id: 'evt_test',
    type: 'checkout.session.completed',
    data: { object: { ...session, subscription: 'sub_fixture' } },
  };
  const signature = stripe.webhooks.generateTestHeaderString({
    payload: JSON.stringify(event),
    secret,
  });
  for (let i = 0; i < 2; i++)
    assert.equal(
      (
        await post('stripe/webhook', event, '', {
          'stripe-signature': signature,
        })
      ).status,
      200,
    );
  assert.equal(members.size, 0);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to[0], email);
  const returned = await post('signup/exchange', { token });
  assert.equal(returned.status, 200);
  const status = await realFetch(url + '/api/signup/status', {
    headers: { cookie: returned.cookie },
  });
  assert.equal((await status.json()).email, email);
  assert.equal((await post('signup/exchange', { token })).status, 410);
  const mailToken = messages[0].text.match(/#setup=(\S+)/)[1];
  const setup = await post('signup/exchange', { token: mailToken });
  assert.equal(setup.status, 200);
  assert.equal(
    (await post('signup/exchange', { token: mailToken })).status,
    410,
  );
  assert.equal(
    (await post('signup/finish', { username: 'alex', password }, setup.cookie))
      .status,
    409,
  );
  members.set('taken', {
    uuid: 'preexisting',
    id: 'taken',
    email: 'other@example.test',
    displayName: 'Existing',
    groups: [],
  });
  assert.equal(
    (await post('signup/finish', { username: 'taken', password }, setup.cookie))
      .status,
    409,
  );
  assert.equal(
    (await post('signup/finish', { username, password }, setup.cookie)).status,
    503,
  );
  assert.equal(storage.getUser(username), undefined);
  await post('signup/recover', { email });
  assert.equal(messages.length, 2);
  const finished = await post(
    'signup/finish',
    { username, password },
    setup.cookie,
  );
  assert.equal(finished.status, 201);
  const user = finished.body.user;
  assert.equal(user.stripeSubscriptionId, 'sub_fixture');
  assert.equal(user.lastPaymentAmountMinor, 4999);
  assert.equal(user.subscriptionPlan, plan);
  assert.equal((await post('signup/exchange', { token })).status, 410);
  assert.equal((await post('signup/checkout', { email, plan })).status, 409);
  assert.equal(payments.length, 1);
  const login = await post('user/login', { usernameOrEmail: email, password });
  assert.equal(login.status, 200);
  const edit = {
    userId: user.id,
    action: 'update',
    email: 'changed@example.test',
    displayName: 'Sloth',
    firstName: 'First',
    lastName: 'Last',
  };
  assert.equal(
    (
      await post(
        'user/profile',
        { ...edit, currentPassword: 'wrong' },
        login.cookie,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await post(
        'user/profile',
        { ...edit, userId: 'admin', currentPassword: password },
        login.cookie,
      )
    ).status,
    401,
  );
  const changed = await post(
    'user/profile',
    { ...edit, currentPassword: password, isAdmin: true },
    login.cookie,
  );
  assert.equal(changed.status, 200);
  assert.equal(members.get(username).email, edit.email);
  assert.equal(storage.getUser(username).displayName, edit.displayName);
  assert.equal(storage.getUser(username).isAdmin, false);
  const avatar='/9j/2Q==';
  const withAvatar=await post('user/profile',{...edit,currentPassword:password,avatar},login.cookie);
  assert.equal(withAvatar.status,200);
  assert.equal(members.get(username).avatar,avatar);
  assert.equal(withAvatar.body.profile.avatar,avatar);
  const readAvatar=await post('user/profile',{userId:user.id,action:'read'},login.cookie);
  assert.equal(readAvatar.body.profile.avatar,avatar);
  const withoutAvatar=await post('user/profile',{...edit,currentPassword:password,avatar:''},login.cookie);
  assert.equal(withoutAvatar.status,200);
  assert.equal(withoutAvatar.body.profile.avatar,undefined);

  const updated = await post(
    'user/profile',
    {
      userId: user.id,
      action: 'password',
      currentPassword: password,
      password: 'my-new-password',
    },
    login.cookie,
  );
  assert.equal(updated.status, 200);
  assert.equal(
    (
      await post(
        'user/profile',
        { userId: user.id, action: 'read' },
        finished.cookie,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await post(
        'user/profile',
        { userId: user.id, action: 'read' },
        updated.cookie,
      )
    ).status,
    200,
  );
  assert.equal(
    (await post('user/login', { usernameOrEmail: edit.email, password }))
      .status,
    401,
  );
  assert.equal(
    (
      await post('user/login', {
        usernameOrEmail: edit.email,
        password: 'my-new-password',
      })
    ).status,
    200,
  );
  assert.ok(
    !readFileSync(join(base, 'data/lldap-discord-db.json'), 'utf8').includes(
      'my-new-password',
    ),
  );
  // The portal reviews a change to the existing subscription before applying it.
  const sub = {
    id: 'sub_fixture',
    customer: 'cus_fixture',
    status: 'active',
    currency: 'usd',
    metadata: { plan: 'quarterly' },
    items: {
      has_more: false,
      data: [
        {
          id: 'si_member',
          quantity: 1,
          current_period_end: now + 86400,
          price: {
            recurring: { interval: 'month', interval_count: 3 },
            tax_behavior: 'unspecified',
          },
        },
      ],
    },
  };
  let portalRequest;
  let cancelCount = 0;
  let checkoutHistory = [];
  let portalConfig;
  let targetPrice;
  const api = stripeService.getStripeClient();
  stripeService.getStripeClient = () => ({
    ...api,
    customers: { list: () => [{ id: 'cus_fixture' }] },
    checkout: { sessions: { list: () => checkoutHistory } },
    subscriptions: {
      retrieve: async (id) => {
        assert.equal(id, sub.id);
        return sub;
      },
      cancel: async (id) => {
        assert.equal(id, sub.id);
        sub.status = 'canceled';
        cancelCount++;
      },
    },
    prices: {
      list: async () => ({ data: targetPrice ? [targetPrice] : [] }),
      create: async (args) => {
        assert.equal(args.unit_amount, 15999);
        assert.equal(args.recurring.interval_count, 12);
        return (targetPrice = { id: 'price_annual', product: 'prod_annual' });
      },
    },
    billingPortal: {
      configurations: {
        list: () => (portalConfig ? [portalConfig] : []),
        create: async (args) => {
          assert.deepEqual(args.features.subscription_update.products, [
            { product: 'prod_annual', prices: ['price_annual'] },
          ]);
          return (portalConfig = { ...args, id: 'cfg_annual' });
        },
      },
      sessions: {
        create: async (args) => {
          portalRequest = args;
          return { url: 'https://billing.example.test/review' };
        },
      },
    },
  });
  const billing = (endpoint, fields = {}) =>
    post('user/' + endpoint, { userId: user.id, ...fields }, updated.cookie);
  const change = { plan: 'annual', amount: 15999, currency: 'usd' };
  assert.equal((await billing('billing-details')).body.kind, 'stripe');
  assert.equal(
    (await billing('change-plan', { ...change, userId: 'admin' })).status,
    401,
  );
  assert.equal(
    (await billing('change-plan', { ...change, amount: 1 })).status,
    409,
  );
  assert.equal(
    (await billing('change-plan', change)).body.url,
    'https://billing.example.test/review',
  );
  assert.deepEqual(portalRequest.flow_data.subscription_update_confirm, {
    subscription: sub.id,
    items: [{ id: 'si_member', price: 'price_annual', quantity: 1 }],
  });
  assert.equal(storage.getUser(user.id).subscriptionPlan, 'quarterly');
  sub.items.data[0].price.recurring.interval_count = 12;
  const changedEvent = {
    id: 'evt_changed',
    type: 'customer.subscription.updated',
    data: { object: { id: sub.id } },
  };
  await post('stripe/webhook', changedEvent, '', {
    'stripe-signature': stripe.webhooks.generateTestHeaderString({
      payload: JSON.stringify(changedEvent),
      secret,
    }),
  });
  assert.equal(storage.getUser(user.id).subscriptionPlan, 'annual');
  directory.removeUserFromGroup = async () => true;
  assert.equal(
    (await billing('cancel-subscription')).body.user.subscriptionStatus,
    'inactive',
  );
  assert.equal(cancelCount, 1);
  // A matching email alone never links a different LLDAP-Subscribe member's billing.
  checkoutHistory = [
    { client_reference_id: 'someone-else', subscription: sub.id },
  ];
  storage.saveUser({
    ...storage.getUser(user.id),
    subscriptionStatus: 'lifetime',
    subscriptionPlan: 'lifetime',
  });
  assert.equal((await billing('billing-details')).body.kind, 'none');
  assert.equal((await billing('cancel-subscription')).status, 500);
  assert.equal(cancelCount, 1);
  sub.status = 'active';
  checkoutHistory = [{ client_reference_id: user.id, subscription: sub.id }];
  assert.equal((await billing('billing-details')).body.kind, 'stripe');
  assert.equal(
    (await billing('cancel-subscription')).body.user.subscriptionStatus,
    'lifetime',
  );
  assert.equal(cancelCount, 2);
  // Direct Pay changes only the simulated cycle and preserves the existing expiration.
  storage.updateSettings({
    stripe: { ...storage.getSettings().stripe, directMode: true },
  });
  stripeService.getStripeClient = () => null;
  const end = new Date((now + 86400) * 1000).toISOString();
  storage.saveUser({
    ...storage.getUser(user.id),
    subscriptionStatus: 'active',
    subscriptionPlan: 'monthly',
    stripeCustomerId: undefined,
    currentPeriodEnd: end,
  });
  assert.equal((await billing('billing-details')).body.kind, 'direct');
  const direct = await billing('change-plan', change);
  assert.equal(direct.body.user.subscriptionPlan, 'annual');
  assert.equal(direct.body.user.currentPeriodEnd, end);
  assert.equal(
    (await billing('cancel-subscription')).body.user.subscriptionStatus,
    'inactive',
  );
});
