'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiBase } from '@/lib/api';
import { useWebSocket } from '@/contexts/WebSocketContext';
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
  type ResizeColumn = 'list' | 'details';
  const [users, setUsers] = useState<ActiveUser[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listWidth, setListWidth] = useState(280);
  const [detailsWidth, setDetailsWidth] = useState(430);
  const resizeRef = useRef<{ column: ResizeColumn; startX: number; startWidth: number } | null>(null);
  const { socket } = useWebSocket();
  // Render the pane immediately; the first visitor snapshot loads in the
  // background so navigation does not flash a loading banner.
  const [loading, setLoading] = useState(false);
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const fetchUsers = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`${getApiBase()}/api/admin/active-users`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const nextUsers = await res.json();
        setUsers(nextUsers);
        setSelectedId((current) => current && nextUsers.some((user: ActiveUser) => user.id === current) ? current : nextUsers[0]?.id || null);
      }
    }
    finally { setLoading(false); }
  }, [token]);
  // Initial snapshot only; subsequent changes arrive over the visitor socket.
  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  // Keep the active-user panes live. The five-second fetch remains as a
  // recovery path for reconnects, but normal browsing updates arrive here.
  useEffect(() => {
    if (!socket) return;
    const onVisitorNew = () => { fetchUsers(); };
    const onSocketConnect = () => { fetchUsers(); };
    const onVisitorContext = (event: { visitorId: string; context: Record<string, any> }) => {
      setUsers((previous) => previous.map((user) => user.id !== event.visitorId ? user : {
        ...user,
        currentPage: event.context.pageUrl || user.currentPage,
        pageTitle: event.context.pageTitle || user.pageTitle,
        pathHistory: Array.isArray(event.context.pathHistory) ? event.context.pathHistory : user.pathHistory,
        browser: event.context.browser || user.browser,
        operatingSystem: event.context.operatingSystem || user.operatingSystem,
        userAgent: event.context.userAgent || user.userAgent,
        screen: event.context.screenWidth ? `${event.context.screenWidth}×${event.context.screenHeight || ''}` : user.screen,
        language: event.context.language || user.language,
        timezone: event.context.timezone || user.timezone,
        referrer: event.context.referrer || user.referrer,
        returningVisitor: event.context.returningVisitor ?? user.returningVisitor,
        detailsEntered: event.context.detailsEntered ?? user.detailsEntered,
        visitCount: Number(event.context.visitCount || user.visitCount),
      }));
    };
    socket.on('widget:visitor:new', onVisitorNew);
    socket.on('widget:visitor:context', onVisitorContext);
    socket.on('connect', onSocketConnect);
    return () => {
      socket.off('widget:visitor:new', onVisitorNew);
      socket.off('widget:visitor:context', onVisitorContext);
      socket.off('connect', onSocketConnect);
    };
  }, [socket, fetchUsers]);

  const startResize = useCallback((column: ResizeColumn, event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    resizeRef.current = { column, startX: event.clientX, startWidth: column === 'list' ? listWidth : detailsWidth };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, [listWidth, detailsWidth]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const resize = resizeRef.current;
      if (!resize) return;
      const width = resize.startWidth + event.clientX - resize.startX;
      if (resize.column === 'list') setListWidth(Math.max(220, Math.min(420, width)));
      else setDetailsWidth(Math.max(300, Math.min(700, width)));
    };
    const stop = () => { resizeRef.current = null; document.body.style.cursor = ''; document.body.style.userSelect = ''; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
  }, []);

  const selected = users.find((user) => user.id === selectedId) || null;

  return <div className={styles.page}>
    <div className={styles.toolbar}><span className={styles.muted}>{users.length} active widget session{users.length === 1 ? '' : 's'} · refreshes every 5 seconds</span></div>
    {loading ? <div className={styles.empty}>Loading active users…</div> : !users.length ? <div className={styles.empty}>No active widget sessions right now.</div> : <div className={styles.activeLayout} style={{ gridTemplateColumns: `${listWidth}px 9px ${detailsWidth}px 9px minmax(320px, 1fr)` }}>
      <aside className={styles.activeList}>
        <div className={styles.panelTitle}>Live visitors</div>
        {users.map(user => <button className={`${styles.userRow} ${selectedId === user.id ? styles.userRowSelected : ''}`} key={user.id} onClick={() => setSelectedId(user.id)}>
          <span className={`${styles.userAvatar} ${user.status === 'online' ? styles.avatarOnline : ''}`}><i className="fas fa-user" /></span>
          <span className={styles.userRowText}><strong>{user.name}</strong><small>{user.currentPage ? new URL(user.currentPage).pathname : 'Page unavailable'}</small></span>
          <span className={`${styles.pill} ${user.status === 'online' ? styles.online : styles.away}`}><span className={styles.dot} /></span>
        </button>)}
      </aside>

      <div className={styles.divider} role="separator" aria-label="Resize active visitor list" onPointerDown={(event) => startResize('list', event)} />

      <section className={styles.activeDetails}>
        {!selected ? <div className={styles.empty}>Select a visitor</div> : <>
          <div className={styles.panelHeader}><div><h2>{selected.name}</h2><span className={styles.muted}>{selected.status} · {selected.returningVisitor ? 'Returning visitor' : 'New visitor'}</span></div><span className={styles.detailBadge}>{selected.detailsEntered ? 'Details entered' : 'Anonymous'}</span></div>
          <div className={styles.detailGrid}>
            <div className={styles.detail}><div className={styles.label}>Current page</div><div className={styles.value}>{selected.currentPage || 'Unknown'}</div></div>
            <div className={styles.detail}><div className={styles.label}>Time on site</div><div className={styles.value}>{duration(selected.sessionStartedAt)}</div></div>
            <div className={styles.detail}><div className={styles.label}>Contact</div><div className={styles.value}>{selected.contactEmail || 'Not supplied'}</div></div>
            <div className={styles.detail}><div className={styles.label}>Browser / OS</div><div className={styles.value}>{selected.browser || 'Unknown'} · {selected.operatingSystem || 'Unknown'}</div></div>
            <div className={styles.detail}><div className={styles.label}>System</div><div className={styles.value}>{selected.screen || 'Unknown'} · {selected.language || ''}</div></div>
            <div className={styles.detail}><div className={styles.label}>Location</div><div className={styles.value}>{[selected.location?.city, selected.location?.region, selected.location?.countryCode].filter(Boolean).join(', ') || 'Unavailable'}</div></div>
          </div>
          <div className={styles.historySection}><div className={styles.panelTitle}>Site history</div>{selected.pathHistory.length ? <ol className={styles.history}>{selected.pathHistory.map((path, i) => <li key={`${path.url}-${i}`}><span>{path.url}</span>{path.at && <small>{new Date(path.at).toLocaleTimeString('en-GB')}</small>}</li>)}</ol> : <div className={styles.muted}>No page history recorded.</div>}</div>
        </>}
      </section>

      <div className={styles.divider} role="separator" aria-label="Resize active visitor details" onPointerDown={(event) => startResize('details', event)} />

      <section className={styles.activeChat}>
        {!selected ? <div className={styles.empty}>Select a visitor to open live chat.</div> : <>
          <div className={styles.panelHeader}><div><h2>Live chat</h2><span className={styles.muted}>{selected.name} · {selected.status}</span></div><i className="fas fa-comments" /></div>
          <div className={styles.chatEmpty}><i className="fas fa-comment-dots" /><p>Open this visitor in Live Visitors to view and reply to the full conversation.</p><a className={styles.button} href={`/app/admin?guestId=${encodeURIComponent(selected.id)}`}>Open live chat</a></div>
        </>}
      </section>
    </div>}
  </div>;
}
