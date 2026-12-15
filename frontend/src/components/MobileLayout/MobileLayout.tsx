'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { useTheme } from '@/contexts/ThemeContext';
import BurgerMenu from '@/components/BurgerMenu/BurgerMenu';
import BottomNav from '@/components/BottomNav/BottomNav';
import type { User } from '@/types';
import styles from './MobileLayout.module.css';

interface HeaderAction {
  icon: string;
  onClick: () => void;
  title?: string;
  color?: string;
  badge?: string; // small overlay text e.g. "+"
}

interface MobileLayoutProps {
  children: React.ReactNode;
  title: string;
  headerAction?: HeaderAction | HeaderAction[];
  hideBottomNav?: boolean;
  onBack?: () => void;
}

export default function MobileLayout({ children, title, headerAction, hideBottomNav, onBack }: MobileLayoutProps) {
  const { theme: themeMode } = useTheme();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const isDark = themeMode === 'dark';

  // Check authentication
  useEffect(() => {
    const checkAuth = () => {
      const token = localStorage.getItem('token');
      const userData = localStorage.getItem('user');

      console.log('[MobileLayout] Auth check:', {
        hasToken: !!token,
        hasUserData: !!userData,
        userDataValue: userData
      });

      if (!token || !userData || userData === 'undefined' || token === 'undefined') {
        console.log('[MobileLayout] No valid auth found, redirecting to home');
        router.push('/');
        return;
      }

      try {
        const parsedUser = JSON.parse(userData);
        console.log('[MobileLayout] Auth successful:', parsedUser.username);
        setUser(parsedUser);
        setIsAuthenticated(true);
      } catch (e) {
        console.error('[MobileLayout] Failed to parse user data:', e);
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        router.push('/');
      } finally {
        setIsLoading(false);
      }
    };

    const timer = setTimeout(checkAuth, 100);
    return () => clearTimeout(timer);
  }, [router]);

  // Show loading screen while checking auth
  if (isLoading || (!isAuthenticated && !user)) {
    return (
      <div
        className={styles.loadingScreen}
        style={{ backgroundColor: isDark ? '#020d21' : '#f2f8ff' }}
      >
        <div className={styles.loadingContent}>
          <i
            className={`fas fa-spinner fa-spin ${styles.loadingIcon}`}
            style={{ color: isDark ? '#42faff' : '#0086ff' }}
          />
          <p
            className={styles.loadingText}
            style={{ color: isDark ? '#cbe2fc' : '#31597d' }}
          >
            Loading...
          </p>
        </div>
      </div>
    );
  }

  const theme = {
    bg: isDark ? '#020d21' : '#f2f8ff',
    headerBg: isDark ? 'rgba(6, 22, 48, 0.86)' : 'rgba(255, 255, 255, 0.88)',
    border: isDark ? 'rgba(98, 164, 255, 0.18)' : 'rgba(0, 102, 255, 0.14)',
    text: isDark ? '#f8faff' : '#07213f',
    contentText: isDark ? '#cbe2fc' : '#31597d',
  };

  return (
    <div className={styles.root} style={{ backgroundColor: theme.bg, overflow: 'hidden' }}>
      {/* Title Bar - Fixed at Top */}
      <div
        className={styles.header}
        style={{ backgroundColor: theme.headerBg, borderBottom: `1px solid ${theme.border}`, backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }}
      >
        {/* Left: back chevron or burger menu */}
        <div className={styles.headerLeft}>
          {onBack ? (
            <button onClick={onBack} className={styles.backBtn} style={{ color: theme.text }}>
              <i className="fas fa-chevron-left" />
            </button>
          ) : (
            <BurgerMenu isDark={isDark} />
          )}
        </div>

        {/* Centered Title */}
        <div className={styles.headerCenter}>
          <AnimatePresence mode="wait">
            <motion.h1
              key={title}
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ duration: 0.3 }}
              className={styles.headerTitle}
              style={{ color: theme.text }}
            >
              {title}
            </motion.h1>
          </AnimatePresence>
        </div>

        {/* Right spacer / Action Button(s) */}
        <div className={styles.headerRight}>
          <AnimatePresence>
            {headerAction && (Array.isArray(headerAction) ? headerAction : [headerAction]).map((action, i) => (
              <motion.button
                key={i}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.2 }}
                onClick={action.onClick}
                className={styles.headerActionBtn}
                title={action.title}
                style={{ color: action.color ?? theme.text, position: 'relative' }}
              >
                <i className={action.icon}></i>
                {action.badge && (
                  <span style={{
                    position: 'absolute',
                    top: '2px',
                    right: '2px',
                    fontSize: '9px',
                    fontWeight: '900',
                    lineHeight: 1,
                    color: action.color ?? theme.text,
                  }}>
                    {action.badge}
                  </span>
                )}
              </motion.button>
            ))}
          </AnimatePresence>
        </div>
      </div>

      {/* Content Area */}
      <div className={styles.content} style={{ color: theme.contentText }}>
        {children}
      </div>

      {/* Bottom Menu */}
      {!hideBottomNav && <BottomNav />}
    </div>
  );
}
