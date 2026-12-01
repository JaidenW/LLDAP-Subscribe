import { ArrowUpRight } from 'lucide-react';
import { hasPlanPrice, plans, planPrice, type Plan } from '../plans';
import type { PublicConfig } from '../types';

export function PlanPicker({
  config,
  selected,
  onSelect,
}: {
  config: PublicConfig | null;
  selected: Plan;
  onSelect: (plan: Plan) => void;
}) {
  return (
    <fieldset className="plan-grid">
      <legend className="sr-only">Billing cycle</legend>
      {plans.map((plan) => (
        <label className="plan" key={plan.id}>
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
              ? new Intl.NumberFormat('en-US', {
                  style: 'currency',
                  currency: config.currency,
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 2,
                }).format(planPrice(config, plan.id))
              : <small>{config ? 'Unavailable' : 'Loading…'}</small>}{' '}
            {hasPlanPrice(config, plan.id) && <small>/ {plan.interval}</small>}
          </span>
        </label>
      ))}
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
