import { useEffect, useState } from 'react';
type Preview = {
  id: string;
  rows: {
    id: string;
    username: string;
    summary: string;
    skip?: string;
    error?: string;
    done?: boolean;
  }[];
};
async function request(endpoint: string, data: unknown) {
  const r = await fetch('/api/admin/adjustments/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await r.json();
  if (!r.ok) throw Error(result.error);
  return result;
}
export function MemberAdjustments({
  ids,
  refresh,
}: {
  ids: string[];
  refresh: () => void;
}) {
  const [kind, setKind] = useState('migration');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState('');
  const [orders, setOrders] = useState('');
  const [orderPreview, setOrderPreview] = useState('');
  useEffect(() => {
    const id = sessionStorage.getItem('adjustment_preview');
    if (id)
      request('status', { id })
        .then(setPreview)
        .catch(() => sessionStorage.removeItem('adjustment_preview'));
  }, []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice('');
    try {
      await work();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="member-adjustments">
      <summary>Membership adjustments & legacy billing</summary>
      <form
        className="adjustment-form portal-form"
        onChange={() => {
          setPreview(null);
          sessionStorage.removeItem('adjustment_preview');
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          void run(async () => {
            const batch = await request('preview', { ...data, ids, kind });
            sessionStorage.setItem('adjustment_preview', batch.id);
            setPreview(batch);
          });
        }}
      >
        <label>
          Adjustment
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="migration">Offer monthly to lifetime members</option>
            <option value="credit">Add time credit</option>
            <option value="discount">Apply Stripe discount</option>
          </select>
        </label>
        <label>
          Apply to
          <select name="selection">
            <option value="selected">Selected members ({ids.length})</option>
            <option value="lifetime">All lifetime members</option>
          </select>
        </label>
        {kind === 'migration' && (
          <label>
            Lifetime access through (UTC midnight)
            <input type="date" required name="end" />
          </label>
        )}
        {kind === 'credit' && (
          <label>
            Additional days
            <input
              type="number"
              required
              name="days"
              defaultValue="30"
              min="1"
              max="730"
            />
          </label>
        )}
        {kind === 'discount' && (
          <>
            <label>
              Discount (%)
              <input
                type="number"
                required
                name="percent"
                defaultValue="10"
                min="1"
                max="100"
              />
            </label>
            <label>
              Duration
              <select name="months">
                <option value="0">Next invoice</option>
                <option value="3">3 months</option>
                <option value="6">6 months</option>
                <option value="12">12 months</option>
                <option value="-1">Every invoice</option>
              </select>
            </label>
          </>
        )}
        <label>
          Reason
          <input name="reason" required maxLength={250} />
        </label>
        <button disabled={busy} className="portal-secondary">
          Preview changes
        </button>
      </form>
      {preview && (
        <section aria-label="Adjustment preview">
          <ul>
            {preview.rows.map((r) => (
              <li key={r.id}>
                <strong>{r.username}</strong> · {r.skip || r.summary}
                {r.error && ' · ' + r.error}
                {r.done && ' · Applied'}
              </li>
            ))}
          </ul>
          {preview.rows.some((r) => !r.skip && !r.done) && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setPreview(await request('apply', { id: preview.id }));
                  refresh();
                })
              }
            >
              Apply reviewed changes
            </button>
          )}
        </section>
      )}
      <details>
        <summary>Import Upgrade.Chat recurring orders</summary>
        <label className="block">
          Discord ID, order ID
          <textarea
            aria-label="Recurring orders"
            rows={4}
            value={orders}
            onChange={(e) => {
              setOrders(e.target.value);
              setOrderPreview('');
            }}
          />
        </label>
        <button
          className="portal-secondary"
          disabled={busy || !orders.trim()}
          onClick={() =>
            run(async () => {
              const result = await request('orders', {
                records: orders,
                confirm: !!orderPreview,
              });
              if (orderPreview) {
                setOrderPreview('');
                setOrders('');
                setNotice('Billing references saved.');
                refresh();
              } else
                setOrderPreview(
                  result.matched +
                    ' current accounts matched across ' +
                    result.count +
                    ' records.',
                );
            })
          }
        >
          {orderPreview ? 'Confirm recurring orders' : 'Preview matches'}
        </button>{' '}
        {orderPreview}
      </details>
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
