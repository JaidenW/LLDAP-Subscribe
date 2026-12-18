import { ArrowUpRight } from 'lucide-react';
import { hasPlanPrice, plans, planPrice, type Plan } from '../plans';
import type { PublicConfig } from '../types';

function formatMoney(currency: string, amount: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Savings of a multi-month plan vs paying Monthly for the same period. */
function planSavings(config: PublicConfig | null, plan: (typeof plans)[number]) {
  if (!config || plan.months <= 1) return null;
  if (!hasPlanPrice(config, 'monthly') || !hasPlanPrice(config, plan.id)) return null;
  const monthlyTotal = planPrice(config, 'monthly') * plan.months;
  const price = planPrice(config, plan.id);
  const saved = monthlyTotal - price;
  if (!(saved > 0)) return null;
  const percent = (saved / monthlyTotal) * 100;
  return { saved, percent, perMonth: price / plan.months };
}

export function PlanPicker({
  config,
  selected,
  onSelect,
  showTrialNote = true,
}: {
  config: PublicConfig | null;
  selected: Plan;
  onSelect: (plan: Plan) => void;
  showTrialNote?: boolean;
}) {
  return (
    <fieldset className="plan-grid">
      <legend className="sr-only">Billing cycle</legend>
      {plans.map((plan) => {
        const savings = planSavings(config, plan);
        return (
        <label className={`plan plan-${plan.id}`} key={plan.id}>
          <input
            type="radio"
            name="billing-cycle"
            value={plan.id}
            disabled={!hasPlanPrice(config, plan.id)}
            checked={selected === plan.id}
            onChange={() => onSelect(plan.id)}
          />
          <span className="plan-top">
            <span>{plan.label}</span>
            <span className="radio-dot" />
          </span>
          <span className="plan-price">
            {config && hasPlanPrice(config, plan.id)
              ? formatMoney(config.currency, planPrice(config, plan.id))
              : <small>{config ? 'Unavailable' : 'Loading…'}</small>}{' '}
            {hasPlanPrice(config, plan.id) && <small>/ {plan.interval}</small>}
          </span>
          {savings && config && (
            <span className="plan-savings-note">
              Save {formatMoney(config.currency, savings.saved)} (
              {savings.percent.toFixed(savings.percent < 10 ? 1 : 0).replace(/\.0$/, '')}
              %) vs monthly
              <small>
                ≈ {formatMoney(config.currency, savings.perMonth)}/mo
              </small>
            </span>
          )}
          {/* Trial applies to every tier at checkout, but is only
              advertised here on the Monthly card. */}
          {plan.id === 'monthly' &&
            showTrialNote &&
            config &&
            config.freeTrialEnabled !== false && (
            <span className="plan-trial-note">
              {config.freeTrialDays ?? 2}-day free trial for new
              subscribers —{' '}
              {config.freeTrialCardRequiredUpfront === false
                ? 'no card upfront; add one before it ends to continue.'
                : 'card required upfront, cancel before it ends, no charge.'}
            </span>
          )}
        </label>
        );
      })}
    </fieldset>
  );
}
export function ContinueButton({
  children,
  disabled,
}: {
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button className="primary" type="submit" disabled={disabled}>
      {children}
      <ArrowUpRight size={17} />
    </button>
  );
}
