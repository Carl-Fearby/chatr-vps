'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getApiBase } from '@/lib/api';
import styles from './BurgerMenu.module.css';

interface BurgerMenuProps {
  isDark: boolean;
}

export default function BurgerMenu({ isDark }: BurgerMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isSupport, setIsSupport] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    fetch(`${getApiBase()}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => { if (data?.isSupport) setIsSupport(true); })
      .catch(() => {});
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('chatr_user_settings');
    router.push('/');
  };

  const handleOpenSettings = () => {
    setIsOpen(false);
    router.push('/app/settings');
  };

  const bgColor = isDark ? 'rgba(6, 22, 48, 0.96)' : 'rgba(255, 255, 255, 0.96)';
  const textColor = isDark ? '#cbe2fc' : '#31597d';
  const borderColor = isDark ? 'rgba(98, 164, 255, 0.2)' : 'rgba(0, 102, 255, 0.14)';
  const hoverBg = isDark ? 'rgba(66, 250, 255, 0.1)' : 'rgba(0, 134, 255, 0.08)';
  const barColor = isOpen ? '#42faff' : (isDark ? '#f8faff' : '#07213f');

  return (
    <>
      {/* Burger Button */}
      <button className={styles.burgerBtn} onClick={() => setIsOpen(!isOpen)}>
        <div className={styles.burgerIcon}>
          <span className={`${styles.bar} ${isOpen ? styles.barTopOpen : styles.barTop}`} style={{ backgroundColor: barColor }} />
          <span className={`${styles.bar} ${isOpen ? styles.barMidOpen : styles.barMid}`} style={{ backgroundColor: barColor }} />
          <span className={`${styles.bar} ${isOpen ? styles.barBottomOpen : styles.barBottom}`} style={{ backgroundColor: barColor }} />
        </div>
      </button>

      {/* Backdrop */}
      {isOpen && <div className={styles.backdrop} onClick={() => setIsOpen(false)} />}

      {/* Menu Panel */}
      <div
        data-testid="burger-drawer"
        className={`${styles.panel} ${isOpen ? styles.panelOpen : styles.panelClosed}`}
        style={{ backgroundColor: bgColor, borderRight: `1px solid ${borderColor}`, left: isOpen ? '0px' : '-280px', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' }}
      >
        <div className={styles.panelHeader} style={{ borderBottom: `1px solid ${borderColor}` }}>
          <h3 className={styles.panelTitle} style={{ color: textColor }}>Menu</h3>
        </div>

        <div className={styles.panelBody}>
          <button
            onClick={handleOpenSettings}
            className={styles.menuItem}
            style={{ color: textColor }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = hoverBg}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <i className={`fad fa-cog ${styles.menuItemIcon}`}></i>
            <span>Settings</span>
          </button>

          <button
            onClick={() => { setIsOpen(false); window.open(process.env.NEXT_PUBLIC_WEBSITE_URL ? `${process.env.NEXT_PUBLIC_WEBSITE_URL}/dashboard` : 'https://chatr-app.online/dashboard', '_blank'); }}
            className={styles.menuItem}
            style={{ color: textColor }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = hoverBg}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <i className={`fad fa-chart-line ${styles.menuItemIcon}`}></i>
            <span>Dashboard</span>
          </button>

          {isSupport && (
            <>
              <button onClick={() => { setIsOpen(false); router.push('/app/users'); }} className={styles.menuItem} style={{ color: textColor }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = hoverBg} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                <i className={`fad fa-users-cog ${styles.menuItemIcon}`}></i><span>Users</span>
              </button>
              <button onClick={() => { setIsOpen(false); router.push('/app/active-users'); }} className={styles.menuItem} style={{ color: textColor }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = hoverBg} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                <i className={`fad fa-chart-user ${styles.menuItemIcon}`}></i><span>Active Users</span>
              </button>
              <button onClick={() => { setIsOpen(false); router.push('/app/admin'); }} className={styles.menuItem} style={{ color: textColor }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = hoverBg} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                <i className={`fad fa-headset ${styles.menuItemIcon}`}></i><span>Live Visitors</span>
              </button>
            </>
          )}

          <button
            onClick={() => { setIsOpen(false); router.push('/'); }}
            className={styles.menuItem}
            style={{ color: textColor }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = hoverBg}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <i className={`fad fa-globe ${styles.menuItemIcon}`}></i>
            <span>Back to Web</span>
          </button>

          {/* Logout Button */}
          <button
            onClick={handleLogout}
            className={styles.logoutBtn}
            style={{ borderTop: `1px solid ${borderColor}` }}
          >
            <i className={`fad fa-sign-out-alt ${styles.logoutIcon}`}></i>
            <span>Logout</span>
          </button>
        </div>
      </div>
    </>
  );
}
