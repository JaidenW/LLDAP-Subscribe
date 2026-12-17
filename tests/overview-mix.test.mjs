import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('overview membership mix leads with the plan breakdown', () => {
  const panel = readFileSync(new URL('../src/components/AdminPanel.tsx', import.meta.url), 'utf8');
  // Monthly/Quarterly/Annual counts from paying recurring members, trial excluded.
  assert.match(panel, /\['monthly', 'Monthly', 1, settings\?\.stripe\.monthlyPrice/);
  assert.match(panel, /\['quarterly', 'Quarterly', 3, settings\?\.stripe\.quarterlyPrice/);
  assert.match(panel, /\['annual', 'Annual', 12, settings\?\.stripe\.annualPrice/);
  assert.match(panel, /subscriptionStatus === 'active' && u\.subscriptionPlan === plan && !inTrial\(u\)/);
  // Monthly-equivalent revenue and shares are shown per plan.
  assert.match(panel, /monthlyRevenue: \(count \* price\) \/ months/);
  assert.match(panel, /% of paying members/);
  assert.match(panel, /% of revenue/);
  assert.match(panel, /overview-plan-grid/);
  // Other states are secondary.
  assert.match(panel, /overview-mix-secondary/);
  for (const label of ['Trial', 'Lifetime', 'Past due', 'Inactive'])
    assert.match(panel, new RegExp("\\['" + label + "'"));
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.overview-plan-grid \{[^}]*repeat\(3,1fr\)/);
  assert.match(css, /\.mix-plan-annual/);
});

test('overview is symmetrical and integrations have no heading', () => {
  const panel = readFileSync(new URL('../src/components/AdminPanel.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /<h4>Integrations<\/h4>/);
  assert.doesNotMatch(panel, /Connection status for each connected service/);
  assert.match(panel, /aria-label="Integrations"/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.overview-integrations \{[^}]*repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.overview-stats \{[^}]*repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css, /\.overview-mix-secondary \{[^}]*repeat\(4,minmax\(0,1fr\)\)/);
});

test('overview integration cards use brand marks and symmetrical footers', () => {
  const panel = readFileSync(new URL('../src/components/AdminPanel.tsx', import.meta.url), 'utf8');
  for (const id of ['lldap', 'stripe', 'discord']) {
    assert.match(panel, new RegExp(`overview-integration-card is-${id}`));
    assert.match(panel, new RegExp(`<IntegrationBrandIcon id="${id}" />`));
  }
  assert.equal((panel.match(/overview-brand-chip/g) || []).length, 3);
  assert.equal((panel.match(/overview-integration-foot/g) || []).length, 3);
  assert.equal((panel.match(/overview-configure/g) || []).length, 3);
  // Long configure labels trimmed; status pills kept.
  assert.doesNotMatch(panel, /Configure LLDAP & Import Users|Configure Stripe API & Webhooks/);
  assert.match(panel, /overview-status/);
  const icon = readFileSync(new URL('../src/components/IntegrationBrandIcon.tsx', import.meta.url), 'utf8');
  assert.match(icon, /stripe: '#635bff'/);
  assert.match(icon, /discord: '#5865f2'/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.overview-brand-chip \{[^}]*width:36px; height:36px/);
  assert.match(css, /\.overview-integration-foot \{[^}]*margin-top:auto/);
  assert.match(css, /\.overview-integration-card:hover \{[^}]*box-shadow:none/);
});
