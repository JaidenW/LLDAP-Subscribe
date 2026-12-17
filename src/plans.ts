export const plans = [
  { id: 'monthly', label: 'Monthly', months: 1, interval: 'month' },
  { id: 'quarterly', label: 'Quarterly', months: 3, interval: '3 months' },
  { id: 'annual', label: 'Annual', months: 12, interval: 'year' },
] as const;

export type Plan = (typeof plans)[number]['id'];

export type PlanPrices = Record<`${Plan}Price`, number>;

export function planPrice(prices: PlanPrices, plan: Plan) {
  return prices[`${plan}Price`];
}

export function hasPlanPrice(prices: PlanPrices | null, plan: Plan) {
  if (!prices) return false;
  const amount = planPrice(prices, plan);
  return Number.isFinite(amount) && amount > 0;
}
