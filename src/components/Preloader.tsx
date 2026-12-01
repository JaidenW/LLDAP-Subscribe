import { useEffect, useState } from 'react';

export function Preloader({ loading }: { loading: boolean }) {
  const [visible, setVisible] = useState(true);
  const [entryDelay] = useState(() => {
    const boot = document.querySelector('.boot-eye');
    return boot && Number(getComputedStyle(boot).opacity) > 0
      ? '-240ms'
      : '100ms';
  });
  useEffect(() => {
    if (loading) return;
    const timer = window.setTimeout(() => setVisible(false), 280);
    return () => window.clearTimeout(timer);
  }, [loading]);
  if (!visible) return null;
  return (
    <div
      className={'site-loader' + (loading ? '' : ' site-loader-exiting')}
      role="status"
      aria-label="Loading website"
    >
      <div className="cylon-eye" style={{ animationDelay: entryDelay }}>
        <span />
      </div>
    </div>
  );
}
