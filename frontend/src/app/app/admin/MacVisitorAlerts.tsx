'use client';

import { useEffect, useState } from 'react';
import type { MacAlertBridge, MacAlertState } from '@/lib/macVisitorAlerts';
import styles from './admin.module.css';

const descriptions: Record<MacAlertState, string> = {
  undetermined: 'Get visitor and message notifications while Chatr is running on this Mac.',
  enabled: 'New visitors and incoming messages notify you while Chatr is running, including with its window closed.',
  quiet: 'Alerts are on. To see banners, choose a banner style for Chatr in System Settings → Notifications.',
  denied: 'Allow notifications for Chatr in System Settings → Notifications.',
  disabled: 'Visitor and message alerts are turned off on this Mac.',
};

export default function MacVisitorAlerts({ bridge }: { bridge: MacAlertBridge }) {
  const [state, setState] = useState<MacAlertState | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => bridge('status').then(value => {
      if (active) { setState(value); setMessage(''); }
    }).catch(() => {
      if (active) setMessage('Could not check Mac notification settings.');
    });
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [bridge]);

  async function update(command: 'enable' | 'disable' | 'test' | 'status') {
    setBusy(true);
    setMessage('');
    try {
      const next = await bridge(command);
      setState(next);
      if (command === 'test' && (next === 'enabled' || next === 'quiet')) {
        setMessage('Test notification sent to macOS.');
      }
    } catch {
      setMessage('Could not update Mac visitor alerts. Check Chatr’s notification settings and retry.');
    } finally {
      setBusy(false);
    }
  }

  const enabled = state === 'enabled' || state === 'quiet';
  return (
    <div className={styles.alertBar}>
      {state === 'denied' || !state ? (
        <button type="button" disabled={busy} onClick={() => update('status')}>Check Mac permissions</button>
      ) : (
        <button type="button" disabled={busy} aria-pressed={enabled} onClick={() => update(enabled ? 'disable' : 'enable')}>
          {enabled ? 'Turn off Mac alerts' : 'Enable Mac alerts'}
        </button>
      )}
      {enabled && <button type="button" disabled={busy} onClick={() => update('test')}>Test notification</button>}
      <span role="status">{message || (state ? descriptions[state] : 'Checking Mac notification settings…')}</span>
    </div>
  );
}
