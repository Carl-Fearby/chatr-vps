'use client';

import { useCallback, useEffect, useState } from 'react';
import { getApiBase } from '@/lib/api';
import styles from '../support.module.css';

interface ActiveUser {
  id: string; name: string; contactEmail: string | null; status: 'online' | 'away' | 'offline';
  sessionStartedAt: string; lastSeen: string | null; currentPage: string | null; pageTitle: string | null;
  referrer: string | null; pathHistory: { url: string; title?: string | null; at?: string }[];
  browser: string | null; operatingSystem: string | null; userAgent: string | null; screen: string | null;
  language: string | null; timezone: string | null; returningVisitor: boolean; detailsEntered: boolean; visitCount: number;
  location: { ipAddress: string | null; countryCode: string | null; country: string | null; region: string | null; city: string | null };
}

function duration(start: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(start).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

export default function ActiveUsersPage() {
  const [users, setUsers] = useState<ActiveUser[]>([]);
  const [loading, setLoading] = useState(true);
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const fetchUsers = useCallback(async () => {
    if (!token) return;
    try { const res = await fetch(`${getApiBase()}/api/admin/active-users`, { headers: { Authorization: `Bearer ${token}` } }); if (res.ok) setUsers(await res.json()); }
    finally { setLoading(false); }
  }, [token]);
  useEffect(() => { fetchUsers(); const timer = window.setInterval(fetchUsers, 5000); return () => window.clearInterval(timer); }, [fetchUsers]);

  return <div className={styles.page}>
    <div className={styles.toolbar}><span className={styles.muted}>{users.length} active widget session{users.length === 1 ? '' : 's'} · refreshes every 5 seconds</span></div>
    {loading ? <div className={styles.empty}>Loading active users…</div> : !users.length ? <div className={styles.empty}>No active widget sessions right now.</div> : <div className={styles.grid}>
      {users.map(user => <div className={styles.card} key={user.id}>
        <div className={styles.row}><div><div className={styles.name}>{user.name}</div><div className={styles.small}>{user.contactEmail || 'No contact details entered'} · {user.returningVisitor ? 'Returning visitor' : 'New visitor'}</div></div><span className={`${styles.pill} ${user.status === 'online' ? styles.online : styles.away}`}><span className={styles.dot} />{user.status}</span></div>
        <div className={styles.details}>
          <div className={styles.detail}><div className={styles.label}>Current page</div><div className={styles.value}>{user.currentPage ? <a href={user.currentPage} target="_blank" rel="noreferrer">{user.pageTitle || user.currentPage}</a> : 'Unknown'}</div></div>
          <div className={styles.detail}><div className={styles.label}>Time on site</div><div className={styles.value}>{duration(user.sessionStartedAt)}</div></div>
          <div className={styles.detail}><div className={styles.label}>Visitor state</div><div className={styles.value}>{user.detailsEntered ? 'Details entered' : 'Anonymous'} · {user.visitCount} visit{user.visitCount === 1 ? '' : 's'}</div></div>
          <div className={styles.detail}><div className={styles.label}>Browser / OS</div><div className={styles.value}>{user.browser || 'Unknown'} · {user.operatingSystem || 'Unknown'}</div></div>
          <div className={styles.detail}><div className={styles.label}>System</div><div className={styles.value}>{user.screen || 'Unknown'} · {user.language || ''} {user.timezone || ''}</div></div>
          <div className={styles.detail}><div className={styles.label}>Referrer</div><div className={styles.value}>{user.referrer || 'Direct visit'}</div></div>
          <div className={styles.detail}><div className={styles.label}>Location</div><div className={styles.value}>{[user.location?.city, user.location?.region, user.location?.countryCode].filter(Boolean).join(', ') || 'Unavailable from current proxy'}</div></div>
        </div>
        {!!user.pathHistory.length && <ol className={styles.history}>{user.pathHistory.map((path, i) => <li key={`${path.url}-${i}`}><a href={path.url} target="_blank" rel="noreferrer">{path.title || path.url}</a>{path.at && <span className={styles.small}> · {new Date(path.at).toLocaleTimeString('en-GB')}</span>}</li>)}</ol>}
      </div>)}
    </div>}
  </div>;
}
