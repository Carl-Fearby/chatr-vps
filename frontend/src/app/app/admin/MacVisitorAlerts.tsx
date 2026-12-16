'use client';

import { useEffect, useState } from 'react';
import type { MacAlertBridge, MacAlertState } from '@/lib/macVisitorAlerts';
import styles from '@/components/settings/SettingsPanel.module.css';

const descriptions: Partial<Record<MacAlertState, string>> = {
  quiet: 'Alerts are on. To see banners, choose a banner style for Chatr in System Settings → Notifications.',
  denied: 'Allow notifications for Chatr in System Settings → Notifications.',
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

  async function update(command: 'enable' | 'disable' | 'status') {
    setBusy(true);
    setMessage('');
    try {
      const next = await bridge(command);
      setState(next);
    } catch {
      setMessage('Could not update Mac visitor alerts. Check Chatr’s notification settings and retry.');
    } finally {
      setBusy(false);
    }
  }

  const enabled = state === 'enabled' || state === 'quiet';
  const status = message || (state ? descriptions[state] : 'Checking Mac notification settings…');
  return (
    <div className={styles.notificationRow}>
      {state === 'denied' || !state ? (
        <button type="button" disabled={busy} onClick={() => update('status')}>Check Mac permissions</button>
      ) : (
        <button type="button" disabled={busy} aria-pressed={enabled} onClick={() => update(enabled ? 'disable' : 'enable')}>
          {enabled ? 'Turn off notifications' : 'Enable notifications'}
        </button>
      )}
      {status && <span role="status">{status}</span>}
    </div>
  );
}
