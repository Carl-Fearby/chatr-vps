'use client';

import { useEffect, useState } from 'react';
import { getApiBase } from '@/lib/api';
import MacVisitorAlerts from './MacVisitorAlerts';
import type { MacAlertBridge } from '@/lib/macVisitorAlerts';
import styles from './admin.module.css';

async function request(token: string, method = 'GET', device?: PushSubscription) {
  const response = await fetch(getApiBase() + '/api/admin/visitor-alerts', {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: device ? JSON.stringify(device) : undefined,
  });
  if (method === 'GET' && response.status === 403) return null;
  if (!response.ok) throw new Error('Visitor alert request failed');
  return response;
}

export default function VisitorAlerts({ token }: { token: string | null }) {
  const [bridge, setBridge] = useState<MacAlertBridge | null>();
  useEffect(() => { setBridge(() => window.chatrVisitorAlerts ?? null); }, []);
  if (!token || bridge === undefined) return null;
  return bridge ? <MacVisitorAlerts bridge={bridge} /> : <BrowserVisitorAlerts token={token} />;
}

function BrowserVisitorAlerts({ token }: { token: string }) {
  const [key, setKey] = useState('');
  const [device, setDevice] = useState<PushSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) return;
    let active = true;
    async function init(auth: string) {
      const response = await request(auth);
      if (!response) return;
      const { publicKey } = await response.json();
      if (!active || !publicKey) return;
      if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
        const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        setMessage(ios ? 'Add Chatr to your Home Screen and open it there to enable push notifications.'
          : 'This browser does not support push notifications.');
        return;
      }
      await navigator.serviceWorker.register('/sw.js');
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (!active) return;
      if (existing) await request(auth, 'POST', existing);
      if (active) {
        setDevice(existing);
        setKey(publicKey);
      }
    }
    init(token).catch(() => {
      if (active) {
        setMessage('Could not check visitor alerts. Refresh to retry.');
      }
    });
    return () => { active = false; };
  }, [token]);

  async function toggle() {
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      if (device) {
        await request(token, 'DELETE', device);
        await device.unsubscribe();
        setDevice(null);
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          setMessage('Allow notifications for Chatr in your browser or device settings.');
          return;
        }
        const registration = await navigator.serviceWorker.ready;
        const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        await request(token, 'POST', sub);
        setDevice(sub);
      }
    } catch {
      setMessage('Could not update alerts. Check notification settings and retry.');
    } finally {
      setBusy(false);
    }
  }

  if (!key && !message) return null;
  return (
    <div className={styles.alertBar}>
      {key && <button type="button" disabled={busy} onClick={toggle} aria-pressed={!!device}>
        <i className={device ? 'fas fa-bell' : 'far fa-bell'} aria-hidden="true" />
        {busy ? 'Updating…' : device ? 'Turn off visitor alerts' : 'Enable visitor alerts'}
      </button>}
      <span role="status">{message || (device ? 'Push enabled on this device' : 'Get notified even when Chatr is closed')}</span>
    </div>
  );
}
