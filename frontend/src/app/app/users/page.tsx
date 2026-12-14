'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApiBase } from '@/lib/api';
import styles from '../support.module.css';

interface RegisteredUser {
  id: string; email: string | null; username: string; displayName: string | null;
  firstName: string | null; lastName: string | null; isSupport: boolean;
  emailVerified: boolean; phoneVerified: boolean; createdAt: string; lastSeen: string | null;
}

export default function UsersPage() {
  const [users, setUsers] = useState<RegisteredUser[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

  const fetchUsers = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`${getApiBase()}/api/admin/users`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 403) { setError('Support access required'); return; }
      if (!res.ok) throw new Error('Could not load users');
      setUsers(await res.json()); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load users'); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(u => [u.displayName, u.username, u.email, u.firstName, u.lastName].some(v => v?.toLowerCase().includes(q)));
  }, [users, query]);

  async function setSupport(user: RegisteredUser) {
    if (!token) return;
    const next = !user.isSupport;
    const res = await fetch(`${getApiBase()}/api/admin/users/${user.id}/support`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isSupport: next }),
    });
    if (res.ok) setUsers(prev => prev.map(u => u.id === user.id ? { ...u, isSupport: next } : u));
  }

  if (error) return <div className={styles.page}><div className={styles.empty}>{error}</div></div>;
  return <div className={styles.page}>
    <div className={styles.toolbar}>
      <input className={styles.search} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search registered users…" />
      <span className={styles.muted}>{filtered.length} users</span>
    </div>
    {loading ? <div className={styles.empty}>Loading users…</div> : <div className={styles.grid}>
      {filtered.map(user => <div className={styles.card} key={user.id}>
        <div className={styles.row}>
          <div><div className={styles.name}>{user.displayName || user.username}</div><div className={styles.small}>{user.username} · {user.email || 'No email'}</div></div>
          <button className={`${styles.button} ${user.isSupport ? styles.danger : styles.buttonSecondary}`} onClick={() => setSupport(user)}>
            {user.isSupport ? 'Remove support' : 'Make support'}
          </button>
        </div>
        <div className={styles.details}>
          <div className={styles.detail}><div className={styles.label}>Account</div><div className={styles.value}>{user.emailVerified ? 'Email verified' : 'Email unverified'} · {user.phoneVerified ? 'Phone verified' : 'Phone unverified'}</div></div>
          <div className={styles.detail}><div className={styles.label}>Joined</div><div className={styles.value}>{new Date(user.createdAt).toLocaleDateString('en-GB')}</div></div>
          <div className={styles.detail}><div className={styles.label}>Last seen</div><div className={styles.value}>{user.lastSeen ? new Date(user.lastSeen).toLocaleString('en-GB') : 'Never'}</div></div>
        </div>
      </div>)}
      {!filtered.length && <div className={styles.empty}>No registered users found.</div>}
    </div>}
  </div>;
}
