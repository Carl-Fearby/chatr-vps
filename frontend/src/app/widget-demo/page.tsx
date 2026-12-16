'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import styles from './WidgetDemo.module.css';
import { getApiBase } from '@/lib/api';

const API_URL = getApiBase();
const WEBSITE_URL =
  process.env.NEXT_PUBLIC_WEBSITE_URL ||
  (process.env.NODE_ENV === 'development' ? 'https://localhost:3003' : 'https://chatr-app.online');
const BRAND_START = '#00beff';
const BRAND_END = '#007fff';

// In local development, load through Next's same-origin proxy so an untrusted
// backend certificate cannot prevent the widget from executing. In production,
// load directly from the API host so it never depends on the Next proxy port.
const WIDGET_SCRIPT_URL = process.env.NODE_ENV === 'development'
  ? '/widget/chatr.js'
  : `${API_URL}/widget/chatr.js`;

type WidgetTheme = 'auto' | 'dark' | 'light';
type MenuBounds = { headerBottom: number; left: number; right: number; bottom: number };

interface Preset {
  label: string;
  a: string;
  b: string;
}

const PRESETS: Preset[] = [
  { label: 'Chatr',   a: BRAND_START, b: BRAND_END },
  { label: 'Blue',    a: '#3b82f6', b: '#1d4ed8' },
  { label: 'Purple',  a: '#8b5cf6', b: '#5b21b6' },
  { label: 'Green',   a: '#10b981', b: '#047857' },
  { label: 'Pink',    a: '#ec4899', b: '#9d174d' },
  { label: 'Teal',    a: '#14b8a6', b: '#0f766e' },
  { label: 'Red',     a: '#ef4444', b: '#991b1b' },
  { label: 'Amber',   a: '#f59e0b', b: '#b45309' },
];

function isValidHex(h: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(h);
}

export default function WidgetDemoPage() {
  const { theme } = useTheme();
  const [c1, setC1] = useState(BRAND_START);
  const [c2, setC2] = useState(BRAND_END);
  const [hex1, setHex1] = useState(BRAND_START.toUpperCase());
  const [hex2, setHex2] = useState(BRAND_END.toUpperCase());
  const [activePreset, setActivePreset] = useState(0);
  const [copied, setCopied] = useState(false);
  const [widgetTheme, setWidgetTheme] = useState<WidgetTheme>('auto');
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [menuBounds, setMenuBounds] = useState<MenuBounds | null>(null);

  const postAuthState = useCallback(() => {
    let user = null;
    try {
      const token = localStorage.getItem('token');
      const raw = localStorage.getItem('user');
      if (token && raw) user = JSON.parse(raw);
    } catch {
      user = null;
    }
    frame.current?.contentWindow?.postMessage(
      { source: 'chatr-glass-auth', type: 'state', user },
      '*'
    );
  }, []);

  useEffect(() => {
    const websiteOrigin = new URL(WEBSITE_URL).origin;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== websiteOrigin || event.source !== frame.current?.contentWindow) return;
      const data = event.data;

      if (data?.source === 'chatr-glass-nav') {
        const bounds = data.bounds as MenuBounds | undefined;
        setMenuBounds(
          data.expanded && bounds &&
            [bounds.headerBottom, bounds.left, bounds.right, bounds.bottom].every(Number.isFinite)
            ? bounds
            : null
        );
        return;
      }

      if (data?.source !== 'chatr-glass-auth') return;
      if (data.action === 'login' || data.action === 'register') {
        window.location.href = '/login';
      } else if (data.action === 'open-app') {
        window.location.href = '/app';
      } else if (data.action === 'logout') {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        postAuthState();
      }
    };

    const syncAuth = () => postAuthState();
    window.addEventListener('message', onMessage);
    window.addEventListener('storage', syncAuth);
    window.addEventListener('chatr:auth-changed', syncAuth);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', syncAuth);
      window.removeEventListener('chatr:auth-changed', syncAuth);
    };
  }, [postAuthState]);

  // ── Widget lifecycle ────────────────────────────────────────────────────────
  const reloadWidget = useCallback((color1: string, color2: string, wTheme: WidgetTheme) => {
    if (typeof window === 'undefined') return;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    // 1. Remove widget DOM elements
    ['chatr-widget-btn', 'chatr-widget-panel'].forEach((id) => {
      document.getElementById(id)?.remove();
    });

    // 2. Remove injected widget <style>
    document.head.querySelectorAll('style').forEach((s) => {
      if (s.textContent?.includes('#chatr-widget-btn')) s.remove();
    });

    // 3. Reset state
    (window as any).__chatrWidgetLoaded = false;
    (window as any).ChatrWidgetConfig = {
      apiUrl: API_URL,
      title: 'Chatr Support',
      greeting: "Hi there 👋 Need help? We're here!",
      accentColor: color1,
      accentColor2: color2,
      theme: wTheme,
    };

    // 4. Re-inject script with cache-bust — direct from backend, no Next.js proxy cache
    document.getElementById('chatr-widget-script')?.remove();
    const s = document.createElement('script');
    s.id = 'chatr-widget-script';
    s.src = `${WIDGET_SCRIPT_URL}?t=${Date.now()}`;
    s.setAttribute('data-accent-color', color1);
    s.setAttribute('data-accent-color-2', color2);
    s.setAttribute('data-theme', wTheme);
    document.body.appendChild(s);

    // Keep the page where it was when the widget reloads.
    requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
  }, []);

  const debounceReload = useCallback((color1: string, color2: string, wTheme: WidgetTheme) => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = setTimeout(() => reloadWidget(color1, color2, wTheme), 300);
  }, [reloadWidget]);

  // Initial widget load
  useEffect(() => {
    (window as any).ChatrWidgetConfig = {
      apiUrl: API_URL,
      title: 'Chatr Support',
      greeting: "Hi there 👋 Need help? We're here!",
      accentColor: BRAND_START,
      accentColor2: BRAND_END,
      theme: 'auto',
    };
    // Load directly from backend to bypass Next.js proxy cache
    const s = document.createElement('script');
    s.id = 'chatr-widget-script';
    s.src = `${WIDGET_SCRIPT_URL}?t=${Date.now()}`;
    s.setAttribute('data-accent-color', BRAND_START);
    s.setAttribute('data-accent-color-2', BRAND_END);
    s.setAttribute('data-theme', 'auto');
    document.body.appendChild(s);

    return () => {
      document.getElementById('chatr-widget-script')?.remove();
      document.getElementById('chatr-widget-btn')?.remove();
      document.getElementById('chatr-widget-panel')?.remove();
      document.head.querySelectorAll('style').forEach((st) => {
        if (st.textContent?.includes('#chatr-widget-btn')) st.remove();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Colour change handlers ──────────────────────────────────────────────────
  function applyColours(a: string, b: string, presetIndex: number | null) {
    setC1(a); setHex1(a.toUpperCase());
    setC2(b); setHex2(b.toUpperCase());
    setActivePreset(presetIndex ?? -1);
    reloadWidget(a, b, widgetTheme);
  }

  function handlePick1(val: string) {
    setC1(val); setHex1(val.toUpperCase());
    setActivePreset(-1);
    debounceReload(val, c2, widgetTheme);
  }

  function handleHex1(val: string) {
    setHex1(val);
    const v = val.startsWith('#') ? val : '#' + val;
    if (isValidHex(v)) { setC1(v); setActivePreset(-1); debounceReload(v, c2, widgetTheme); }
  }

  function handlePick2(val: string) {
    setC2(val); setHex2(val.toUpperCase());
    setActivePreset(-1);
    debounceReload(c1, val, widgetTheme);
  }

  function handleHex2(val: string) {
    setHex2(val);
    const v = val.startsWith('#') ? val : '#' + val;
    if (isValidHex(v)) { setC2(v); setActivePreset(-1); debounceReload(c1, v, widgetTheme); }
  }

  function handleWidgetTheme(t: WidgetTheme) {
    setWidgetTheme(t);
    reloadWidget(c1, c2, t);
  }

  async function handleResetSession() {
    if (!window.confirm('Reset this anonymous widget visitor and reload the demo?')) return;

    let token: string | null = null;
    try {
      token = JSON.parse(localStorage.getItem('chatr_widget_session') || 'null')?.token || null;
    } catch {
      token = null;
    }

    if (token) {
      try {
        await fetch(`${API_URL}/api/widget/reset-session`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // The local session is still cleared below if the request fails.
      }
    }

    try {
      localStorage.removeItem('chatr_widget_session');
      localStorage.removeItem('chatr_visitor_key');
      sessionStorage.removeItem('chatr_widget_session');
    } catch {
      // Storage can be unavailable in private browsing; reload the page anyway.
    }
    window.location.reload();
  }

  // ── Snippet ─────────────────────────────────────────────────────────────────
  const themeAttr = widgetTheme !== 'auto' ? `\n        data-theme="${widgetTheme}"` : '';
  const snippetText = `<script src="${API_URL}/widget/chatr.js"\n        data-accent-color="${c1}"\n        data-accent-color-2="${c2}"${themeAttr}></script>`;

  function handleCopy() {
    const themeAttrInline = widgetTheme !== 'auto' ? ` data-theme="${widgetTheme}"` : '';
    const oneLine = `<script src="${API_URL}/widget/chatr.js" data-accent-color="${c1}" data-accent-color-2="${c2}"${themeAttrInline}></script>`;
    navigator.clipboard.writeText(oneLine).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const gradientStyle = `linear-gradient(135deg, ${c1}, ${c2})`;
  const headerBottom = Math.ceil(menuBounds?.headerBottom ?? 0);
  const menuLeft = Math.max(0, Math.floor((menuBounds?.left ?? 0) - 24));
  const menuRight = Math.ceil((menuBounds?.right ?? 0) + 24);
  const menuBottom = Math.ceil((menuBounds?.bottom ?? 0) + 24);

  return (
    <div className={styles.page} data-theme={theme}>
      <iframe
        ref={frame}
        src={`${WEBSITE_URL}/glass-template/index.html?header=1`}
        title="Chatr navigation"
        className={styles.siteHeader}
        onLoad={postAuthState}
        style={menuBounds ? {
          height: menuBottom,
          clipPath: `polygon(0 0, 100% 0, 100% ${headerBottom}px, ${menuRight}px ${headerBottom}px, ${menuRight}px ${menuBottom}px, ${menuLeft}px ${menuBottom}px, ${menuLeft}px ${headerBottom}px, 0 ${headerBottom}px)`,
        } : undefined}
      />

      {/* Page content */}
      <main className={styles.main}>
        <div className={styles.intro}>
          <h1 className={styles.title}>Widget Palette Designer</h1>
          <p className={styles.subtitle}>
            Customise the widget colours and theme then copy the embed snippet to use on any site.
          </p>
        </div>

        {/* Palette card */}
        <div className={styles.card}>
          <h2 className={styles.cardTitle}><i className="fas fa-palette" aria-hidden="true" /> Palette Designer</h2>

          {/* Gradient preview */}
          <div
            className={styles.gradientPreview}
            style={{ background: gradientStyle }}
            aria-label="Gradient preview"
          />

          {/* Two colour pickers */}
          <div className={styles.pickersRow}>
            {/* Colour 1 */}
            <div className={styles.pickerGroup}>
              <label className={styles.pickerLabel} htmlFor="pick1">Colour 1 — Start</label>
              <div className={styles.pickerRow}>
                <div className={styles.colourInputWrap} style={{ background: c1 }}>
                  <input
                    type="color"
                    id="pick1"
                    value={c1}
                    onChange={(e) => handlePick1(e.target.value)}
                    aria-label="Gradient start colour"
                  />
                </div>
                <input
                  type="text"
                  className={styles.hexInput}
                  value={hex1}
                  onChange={(e) => handleHex1(e.target.value)}
                  maxLength={7}
                  aria-label="Start colour hex value"
                  spellCheck={false}
                />
              </div>
            </div>

            {/* Colour 2 */}
            <div className={styles.pickerGroup}>
              <label className={styles.pickerLabel} htmlFor="pick2">Colour 2 — End</label>
              <div className={styles.pickerRow}>
                <div className={styles.colourInputWrap} style={{ background: c2 }}>
                  <input
                    type="color"
                    id="pick2"
                    value={c2}
                    onChange={(e) => handlePick2(e.target.value)}
                    aria-label="Gradient end colour"
                  />
                </div>
                <input
                  type="text"
                  className={styles.hexInput}
                  value={hex2}
                  onChange={(e) => handleHex2(e.target.value)}
                  maxLength={7}
                  aria-label="End colour hex value"
                  spellCheck={false}
                />
              </div>
            </div>
          </div>

          {/* Widget theme */}
          <div>
            <div className={styles.sectionLabel}>Widget Theme</div>
            <div className={styles.themeRow} role="radiogroup" aria-label="Widget theme">
              {(['auto', 'light', 'dark'] as WidgetTheme[]).map((t) => (
                <button
                  key={t}
                  className={`${styles.themeBtn} ${widgetTheme === t ? styles.themeBtnActive : ''}`}
                  onClick={() => handleWidgetTheme(t)}
                  aria-pressed={widgetTheme === t}
                  style={widgetTheme === t ? { borderColor: c1, color: c1 } : {}}
                >
                  {t === 'auto' ? '🌗 Auto' : t === 'light' ? '☀️ Light' : '🌙 Dark'}
                </button>
              ))}
            </div>
          </div>

          {/* Preset palettes */}
          <div>
            <div className={styles.sectionLabel}>Presets</div>
            <div className={styles.presetsGrid} role="radiogroup" aria-label="Colour presets">
              {PRESETS.map((p, i) => (
                <button
                  key={p.label}
                  className={`${styles.presetBtn} ${activePreset === i ? styles.presetActive : ''}`}
                  style={{ background: `linear-gradient(135deg, ${p.a}, ${p.b})` }}
                  title={p.label}
                  aria-label={p.label}
                  aria-pressed={activePreset === i}
                  onClick={() => applyColours(p.a, p.b, i)}
                />
              ))}
            </div>
          </div>

          <div className={styles.resetRow}>
            <button type="button" className={styles.resetBtn} onClick={handleResetSession}>
              Reset Session
            </button>
          </div>

          {/* Snippet */}
          <div>
            <div className={styles.sectionLabel}>Embed snippet</div>
            <div
              className={`${styles.snippet} ${copied ? styles.snippetCopied : ''}`}
              style={{ color: c1 }}
              onClick={handleCopy}
              role="button"
              tabIndex={0}
              aria-label="Click to copy embed code"
              onKeyDown={(e) => e.key === 'Enter' && handleCopy()}
            >
              {snippetText}
              <span className={styles.snippetHint}>
                {copied ? '✓ Copied!' : 'Click to copy'}
              </span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
