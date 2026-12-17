import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, storage } from './storage.ts';
import { stripeService } from './stripe.ts';
import { syncEngine } from './syncEngine.ts';
import { subject } from './sessions.ts';
import type { UserAccount } from './types.ts';
import {
  ADJUSTMENT_METADATA,
  LEGACY_ADJUSTMENT_METADATA,
  metadataValue,
} from './legacyNames.mjs';

type Kind = 'migration' | 'credit' | 'discount';
type Row = {
  id: string;
  username: string;
  version: string;
  summary: string;
  end?: string;
  skip?: string;
  done?: boolean;
  error?: string;
  subId?: string;
  period?: number;
  price?: { minor: number; currency: string };
};
type Batch = {
  id: string;
  owner: string;
  created: number;
  kind: Kind;
  percent: number;
  months: number;
  reason: string;
  rows: Row[];
};
const pending = new Set<string>();
const filename = (id: string) =>
  path.join(DATA_DIR, 'adjustment-' + id + '.json');
function save(b: Batch) {
  const file = filename(b.id);
  writeFileSync(file + '.tmp', JSON.stringify(b), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}
function checkUser(u: UserAccount, k: Kind) {
  if (u.removalPending || u.pendingCheckoutId)
    return 'Account change already pending';
  if (u.upgradeOrder) return 'Managed in Upgrade.Chat';
  if (
    k === 'migration' &&
    (u.stripeSubscriptionId ||
      u.subscriptionStatus !== 'lifetime' ||
      u.migrationEnd)
  )
    return 'Requires an unconverted lifetime membership';
  if (
    k === 'credit' &&
    u.legacyDiscordId &&
    !u.managedAccess &&
    u.subscriptionStatus === 'active' &&
    !u.currentPeriodEnd &&
    !u.stripeSubscriptionId
  )
    return 'Legacy role grants ongoing access';
  if (k === 'credit' && u.subscriptionStatus === 'lifetime' && !u.migrationEnd)
    return 'Lifetime access has no end date';
}
const router = Router();
router.post('/status', (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/.test(req.body.id)) throw Error();
    const batch: Batch = JSON.parse(
      readFileSync(filename(req.body.id), 'utf8'),
    );
    if (
      batch.owner !== subject(req, 'admin') ||
      Date.now() - batch.created > 86400000
    )
      throw Error();
    res.json(batch);
  } catch {
    res.status(404).json({ error: 'Preview expired.' });
  }
});
router.post('/preview', async (req, res) => {
  try {
    const { kind, selection, ids, reason } = req.body;
    if (
      !['migration', 'credit', 'discount'].includes(kind) ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.length > 250
    )
      throw Error('Select an adjustment and enter a short reason.');
    if (selection !== 'lifetime' && (!Array.isArray(ids) || !ids.length))
      throw Error('Select members in the table.');
    const users = storage
      .getUsers()
      .filter((u) =>
        selection === 'lifetime'
          ? u.subscriptionStatus === 'lifetime'
          : ids.includes(u.id),
      );
    if (!users.length) throw Error('No matching members.');
    const days = Number(req.body.days),
      percent = Number(req.body.percent),
      months = Number(req.body.months);
    const end = Date.parse(req.body.end);
    if (
      kind === 'migration' &&
      (!Number.isFinite(end) ||
        end <= Date.now() ||
        end > Date.now() + 63072000000)
    )
      throw Error('Choose an access end date within the next two years.');
    if (
      kind === 'credit' &&
      (!Number.isSafeInteger(days) || days < 1 || days > 730)
    )
      throw Error('Enter a credit of 1 to 730 days.');
    if (
      kind === 'discount' &&
      (!Number.isInteger(percent) ||
        percent < 1 ||
        percent > 100 ||
        !Number.isInteger(months) ||
        months < -1 ||
        months > 36)
    )
      throw Error('Check discount percentage and duration.');
    const b: Batch = {
      id: randomUUID(),
      owner: subject(req, 'admin')!,
      created: Date.now(),
      kind,
      percent,
      months,
      reason: reason.trim(),
      rows: [],
    };
    const stripe = storage.getSettings().stripe;
    for (const user of users) {
      const row: Row = {
        id: user.id,
        username: user.username,
        version: user.updatedAt,
        skip: checkUser(user, kind),
        summary: '',
      };
      b.rows.push(row);
      if (row.skip) continue;
      try {
        let base = Math.max(
          Date.now(),
          Date.parse(user.currentPeriodEnd || '') || 0,
          Date.parse(user.migrationEnd || '') || 0,
          Date.parse(user.creditUntil || '') || 0,
        );
        if (
          user.stripeSubscriptionId ||
          user.stripeCustomerId ||
          stripe.secretKey
        ) {
          const { sub } = await stripeService.findBilling(user);
          if (sub) {
            if (
              kind === 'migration' ||
              !['active', 'trialing'].includes(sub.status) ||
              sub.cancel_at_period_end ||
              sub.cancel_at ||
              sub.items.data.length !== 1 ||
              sub.schedule
            )
              throw Error('Existing billing needs review in Stripe.');
            row.subId = sub.id;
            row.period = sub.items.data[0].current_period_end;
            base = Math.max(Date.now(), row.period * 1000);
          }
        }
        if (kind === 'credit')
          row.end = new Date(base + days * 86400000).toISOString();
        if (kind === 'migration') {
          row.end = new Date(end).toISOString();
          row.price = {
            minor: Math.round(stripe.monthlyPrice * 100),
            currency: stripe.currency,
          };
        }
        row.summary =
          kind === 'credit'
            ? (row.subId ? 'Next Stripe billing date' : 'Access through') +
              ' ' +
              row.end
            : kind === 'migration'
              ? 'Lifetime → monthly offer at ' +
                stripe.monthlyPrice +
                ' ' +
                stripe.currency +
                '; access through ' +
                row.end +
                '. Member checkout required.'
              : percent +
                '% off ' +
                (months === 0
                  ? 'the next invoice'
                  : months === -1
                    ? 'recurring invoices'
                    : 'for ' + months + ' months') +
                (row.subId
                  ? ' on existing Stripe billing'
                  : ' at next Stripe checkout');
      } catch (err) {
        row.skip = (err as Error).message;
      }
    }
    save(b);
    res.json(b);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
router.post('/apply', async (req, res) => {
  const id = req.body.id;
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(id) ||
    pending.has(id)
  ) {
    res.status(409).json({ error: 'Invalid or busy operation.' });
    return;
  }
  pending.add(id);
  try {
    const b: Batch = JSON.parse(readFileSync(filename(id), 'utf8'));
    if (b.owner !== subject(req, 'admin') || Date.now() - b.created > 86400000)
      throw Error('Preview these changes again.');
    for (const row of b.rows) {
      if (row.done || row.skip) continue;
      try {
        await stripeService.withBillingLock(row.id, async () => {
          const u = storage.getUser(row.id);
          if (u?.adjustmentId === id) return;
          if (!u || u.updatedAt !== row.version || checkUser(u, b.kind))
            throw Error('Membership changed. Preview again.');
          const client = stripeService.getStripeClient();
          const changes: Partial<UserAccount> = { adjustmentId: id };
          if (row.subId) changes.stripeSubscriptionId = row.subId;
          const key = 'adjust-' + id + '-' + row.id;
          if (b.kind === 'migration') {
            changes.migrationEnd = row.end;
            changes.migrationPrice = row.price;
            changes.managedAccess = true;
          }
          if (b.kind === 'discount') {
            if (!client) throw Error('Configure Stripe to issue discounts.');
            const coupon = await client.coupons.create(
              {
                percent_off: b.percent,
                duration:
                  b.months === 0
                    ? 'once'
                    : b.months === -1
                      ? 'forever'
                      : 'repeating',
                ...(b.months > 0 ? { duration_in_months: b.months } : {}),
                name: 'Membership discount',
              },
              { idempotencyKey: key + '-coupon' },
            );
            if (row.subId) {
              const sub = await client.subscriptions.retrieve(row.subId);
              if (
                sub.discounts.length &&
                metadataValue(sub.metadata, ADJUSTMENT_METADATA, LEGACY_ADJUSTMENT_METADATA) !== id
              )
                throw Error(
                  'Review the existing Stripe discount before replacing it.',
                );
              await client.subscriptions.update(
                row.subId,
                {
                  discounts: [{ coupon: coupon.id }],
                  proration_behavior: 'none',
                  metadata: {
                    [ADJUSTMENT_METADATA]: id,
                    [LEGACY_ADJUSTMENT_METADATA]: '',
                  },
                },
                { idempotencyKey: key },
              );
            } else
              changes.pendingDiscount = {
                id: coupon.id,
                percent: b.percent,
                months: b.months,
              };
          }
          if (b.kind === 'credit') {
            if (row.subId) {
              if (!client) throw Error('Stripe unavailable.');
              const sub = await client.subscriptions.retrieve(row.subId);
              if (
                sub.items.data[0]?.current_period_end !== row.period &&
                metadataValue(sub.metadata, ADJUSTMENT_METADATA, LEGACY_ADJUSTMENT_METADATA) !== id
              )
                throw Error('Billing period changed. Preview again.');
              const end = Math.floor(Date.parse(row.end!) / 1000);
              const updated = await client.subscriptions.update(
                row.subId,
                {
                  trial_end: end,
                  proration_behavior: 'none',
                  metadata: {
                    [ADJUSTMENT_METADATA]: id,
                    [LEGACY_ADJUSTMENT_METADATA]: '',
                  },
                },
                { idempotencyKey: key },
              );
              if (updated.trial_end !== end)
                throw Error('Stripe did not confirm the new billing date.');
              changes.currentPeriodEnd = new Date(end * 1000).toISOString();
            } else if (u.migrationEnd) {
              changes.migrationEnd = row.end;
            } else {
              await syncEngine.setDirectoryRank(u, 'active');
              Object.assign(changes, {
                creditUntil: row.end,
                currentPeriodEnd: row.end,
                subscriptionStatus: 'active',
                subscriptionPlan: 'monthly',
                inLdapGroup: true,
              });
            }
          }
          const current = storage.getUser(row.id);
          if (!current || current.removalPending)
            throw Error('Member unavailable.');
          storage.saveUser({ ...current, ...changes });
          storage.addAuditLog(
            'MANUAL_EDIT',
            u.username,
            b.owner + ' · ' + row.summary + ' · ' + b.reason,
          );
        });
        row.done = true;
        delete row.error;
      } catch (err) {
        row.error = (err as Error).message;
      }
      save(b);
    }
    res.json(b);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  } finally {
    pending.delete(id);
  }
});
router.post('/orders', (req, res) => {
  try {
    const lines = String(req.body.records || '')
      .trim()
      .split(/\r?\n/);
    const entries: Record<string, string> = {};
    const orders = new Set<string>();
    for (const line of lines) {
      const [discord, order, ...extra] = line.split(',').map((v) => v.trim());
      if (
        extra.length ||
        !/^\d{16,20}$/.test(discord) ||
        !/^[\w-]{1,100}$/.test(order) ||
        entries[discord] ||
        (order !== 'ended' && orders.has(order))
      )
        throw Error(
          'Use one unique Discord ID and recurring order ID per line. Use ended for a closed order.',
        );
      entries[discord] = order === 'ended' ? '' : order;
      orders.add(order);
    }
    if (req.body.confirm === true) {
      storage.setOrders(entries);
      storage.addAuditLog(
        'CONFIG_UPDATE',
        subject(req, 'admin')!,
        'Updated ' + lines.length + ' Upgrade.Chat billing references.',
      );
    }
    res.json({
      count: lines.length,
      matched: storage
        .getUsers()
        .filter((u) =>
          [
            u.legacyDiscordId,
            u.upgradeDiscordId,
            u.discordVerified ? u.discordId : '',
          ].some((id) => id && Object.hasOwn(entries, id)),
        ).length,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
export const adjustmentRouter = router;
