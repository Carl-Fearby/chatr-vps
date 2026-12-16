/**
 * Chatr Support Widget
 * Drop-in embeddable chat widget — connects visitors to the Chatr support agent.
 *
 * Simplest usage — all config as data attributes on the script tag:
 *   <script
 *     src="https://api.chatr-app.online/widget/chatr.js"
 *     data-accent-color="#00beff"
 *     data-title="Support Chat"
 *     data-greeting="Hi there 👋 How can we help?"
 *   ></script>
 *
 * Alternative: set window.ChatrWidgetConfig before the script tag:
 *   window.ChatrWidgetConfig = {
 *     apiUrl: 'https://api.chatr-app.online',  // override API base URL
 *     accentColor: '#00beff',                  // override accent colour
 *     greeting: 'Hi! How can we help you?',    // override greeting text
 *     title: 'Support Chat',                   // override chat header title
 *     devMode: true,                           // always start fresh (no session persistence)
 *   };
 *
 * Priority: ChatrWidgetConfig > data-* attribute > built-in default
 */
(function () {
  'use strict';
  function on(e,t,f,o){e.addEventListener(t,f,o)}

  // ── Config ──────────────────────────────────────────────────────────────────
  var cfg = window.ChatrWidgetConfig || {};

  // Auto-detect API URL from the script's own src if not explicitly set.
  // e.g. <script src="http://localhost:3001/widget/chatr.js"> → API_URL = http://localhost:3001
  //      <script src="https://api.chatr-app.online/widget/chatr.js"> → API_URL = https://api.chatr-app.online
  function detectApiUrl() {
    if (cfg.apiUrl) return cfg.apiUrl.replace(/\/$/, '');
    var scripts = document.querySelectorAll('script[src]');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('/widget/chatr.js') !== -1) {
        var m = src.match(/^(https?:\/\/[^/]+)/);
        if (m) return m[1];
      }
    }
    return window.location.protocol + '//' + window.location.host;
  }

  // Read a data attribute from the chatr.js script tag itself.
  // This allows inline config without a separate ChatrWidgetConfig block:
  //   <script src="chatr.js" data-accent-color="#9333ea"></script>
  // Priority: ChatrWidgetConfig > data-* attribute > built-in default
  function getScriptAttr(name) {
    var scripts = document.querySelectorAll('script[src]');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('chatr.js') !== -1) {
        return scripts[i].getAttribute(name) || null;
      }
    }
    return null;
  }

  var API_URL = detectApiUrl();
  var DEFAULT_ACCENT  = '#00beff';
  var DEFAULT_ACCENT2 = '#007fff';
  var ACCENT   = cfg.accentColor || getScriptAttr('data-accent-color') || DEFAULT_ACCENT;

  // Derive a second gradient stop from the accent colour.
  // Shifts hue by -30° and reduces lightness by 15% for a natural-looking gradient.
  // Can be overridden via cfg.accentColor2 or data-accent-color-2 on the script tag.
  function hexToHsl(hex) {
    hex = hex.replace(/^#/, '');
    if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
    var r = parseInt(hex.slice(0,2),16)/255;
    var g = parseInt(hex.slice(2,4),16)/255;
    var b = parseInt(hex.slice(4,6),16)/255;
    var max = Math.max(r,g,b), min = Math.min(r,g,b), h, s, l = (max+min)/2;
    if (max === min) { h = s = 0; } else {
      var d = max - min;
      s = l > 0.5 ? d/(2-max-min) : d/(max+min);
      switch(max) {
        case r: h = ((g-b)/d + (g<b?6:0))/6; break;
        case g: h = ((b-r)/d + 2)/6; break;
        default: h = ((r-g)/d + 4)/6;
      }
    }
    return [h*360, s*100, l*100];
  }
  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(100, s)) / 100;
    l = Math.max(0, Math.min(100, l)) / 100;
    var c = (1 - Math.abs(2*l-1)) * s;
    var x = c * (1 - Math.abs((h/60)%2 - 1));
    var m = l - c/2, r, g, b;
    if      (h < 60)  { r=c; g=x; b=0; }
    else if (h < 120) { r=x; g=c; b=0; }
    else if (h < 180) { r=0; g=c; b=x; }
    else if (h < 240) { r=0; g=x; b=c; }
    else if (h < 300) { r=x; g=0; b=c; }
    else              { r=c; g=0; b=x; }
    var toHex = function(v) { var h = Math.round((v+m)*255).toString(16); return h.length===1?'0'+h:h; };
    return '#' + toHex(r) + toHex(g) + toHex(b);
  }
  function deriveAccent2(hex) {
    var hsl = hexToHsl(hex);
    return hslToHex(hsl[0] - 30, hsl[1], hsl[2] - 15);
  }

  var ACCENT2 = (cfg.accentColor2 != null ? cfg.accentColor2 : null) || getScriptAttr('data-accent-color-2') || ((cfg.accentColor || getScriptAttr('data-accent-color')) ? deriveAccent2(ACCENT) : DEFAULT_ACCENT2);

  var TITLE    = cfg.title       || getScriptAttr('data-title')        || 'Support Chat';
  var GREETING = cfg.greeting    || getScriptAttr('data-greeting')     || 'Hi there 👋 How can we help you today?';

  // devMode: only active when explicitly set via config (devMode: true).
  // Sessions are ALWAYS persisted in localStorage unless devMode is on.
  // Do NOT auto-detect localhost — the demo page and local testing should still
  // retain sessions across refreshes just like production.
  var DEV_MODE = !!cfg.devMode;

  var SESSION_KEY = 'chatr_widget_session';
  var DEFAULT_PROFILE = API_URL + '/assets/default-profile.jpg';
  var AVATAR_IMG_CSS = 'width:100%;height:100%;object-fit:cover;border-radius:50%';
  var ICONS_URL = API_URL + '/widget/icons/';
  var INLINE_ICONS = {
    chat: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z%27/%3E%3C/svg%3E",
    chevron: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%272.5%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27m5 9 7 7 7-7%27/%3E%3C/svg%3E",
    send: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27%23000%27 stroke=%27%23000%27 stroke-width=%271%27%3E%3Cpolygon points=%2722 2 15 22 11 13 2 9 22 2%27/%3E%3Cline x1=%2722%27 y1=%272%27 x2=%2711%27 y2=%2713%27/%3E%3C/svg%3E",
    attach: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48%27/%3E%3C/svg%3E",
    play: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27%23000%27%3E%3Cpolygon points=%275 3 19 12 5 21 5 3%27/%3E%3C/svg%3E",
    pause: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27%23000%27%3E%3Crect x=%276%27 y=%274%27 width=%274%27 height=%2716%27/%3E%3Crect x=%2714%27 y=%274%27 width=%274%27 height=%2716%27/%3E%3C/svg%3E"
  };
  function ico(name, w, h) {
    var u = "url('" + (INLINE_ICONS[name] || ICONS_URL + name + '.svg') + "')";
    return '<span class="chatr-ico" style="width:' + w + 'px;height:' + (h || w) + 'px;mask-image:' + u + '"></span>';
  }
  var ICO_COPY   = '\u29C9';
  var ICO_CHECK  = '\u2713';
  var ICO_VID    = '\uD83C\uDFA5';

  // ── Session storage helpers ──────────────────────────────────────────────────
  // Dev mode: use sessionStorage (cleared when tab closes, but we also clear on init).
  // The server issues the deadline. Saving messages or toggling the panel keeps it.
  function tokenExpiresAt(token) {
    var payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).exp * 1000;
  }
  var store = (function () {
    var s = DEV_MODE ? sessionStorage : localStorage;
    return {
      get: function () {
        try {
          var raw = s.getItem(SESSION_KEY);
          if (!raw) return null;
          var parsed = JSON.parse(raw);
          // Older widgets could keep moving the stored deadline beyond the token expiry.
          var deadline = Math.min(parsed.expiresAt || Infinity, tokenExpiresAt(parsed.token));
          if (!(deadline > Date.now())) {
            s.removeItem(SESSION_KEY);
            return null;
          }
          return parsed;
        } catch (e) { return null; }
      },
      set: function (val) {
        try {
          s.setItem(SESSION_KEY, JSON.stringify(Object.assign({}, val, {
            expiresAt: tokenExpiresAt(val.token),
          })));
        } catch (e) { /* ignore */ }
      },
      clear: function () {
        try { s.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
      },
    };
  }());

  // Prevent double-init
  if (window.__chatrWidgetLoaded) return;
  window.__chatrWidgetLoaded = true;

  // In devMode always start fresh — clear any lingering session from previous runs
  if (DEV_MODE) store.clear();

  // ── State ────────────────────────────────────────────────────────────────────
  var state = {
    open: false,
    phase: 'intro',   // 'intro' | 'chat'
    socket: null,
    token: null,
    guestId: null,
    guestName: null,
    supportAgentId: null,
    supportName: 'Support',
    supportAvatar: null,
    supportOnline: false,
    conversationId: null,
    messages: [],
    unread: 0,
    agentTyping: false,
    contextTimer: null,
    engagementTimer: null,
    engagementQueue: [],
    lastContextUrl: null,
    visitorTrackingStarted: false,
    socketReady: false,
    pendingMessage: null,
  };

  // ── Restore session (production only — devMode always starts fresh) ──────────
  if (!DEV_MODE) {
    var saved = store.get();
    if (saved && saved.guestId && saved.token) {
      state.guestId   = saved.guestId;
      state.token     = saved.token;
      state.guestName = saved.guestName;
      state.messages  = saved.messages || [];
      state.phase     = saved.phase || (saved.guestName ? 'chat' : 'intro');
      state.open      = !!saved.open;
    }
  }

  // ── Theme ─────────────────────────────────────────────────────────────────────
  // Priority: cfg.theme > data-theme attr > 'auto'
  // Values: 'dark' | 'light' | 'auto'  (auto = follows prefers-color-scheme)
  var THEME = cfg.theme || getScriptAttr('data-theme') || 'auto';

  // ── Theme token data (defined once, reused for all selectors) ────────────────
  var THEME_DARK = {
    '--cw-bg':'#0f172a','--cw-bg2':'#1e293b',
    '--cw-border':'#fff1','--cw-border2':'#fff2',
    '--cw-text':'#f1f5f9','--cw-text2':'#e2e8f0','--cw-text3':'#94a3b8','--cw-text4':'#64748b',
    '--cw-input-bg':'#fff1','--cw-recv-bg':'#fff2','--cw-recv-text':'#e2e8f0',
    '--cw-greet-bg':'#fff1','--cw-scroll':'#fff2','--cw-shadow':'#0008',
    '--cw-powered':'#334155','--cw-powered-a':'#475569',
    '--cw-audio-sent-bg':'#fff2','--cw-audio-play-bg':'#fff3',
    '--cw-audio-play-color':'#fff','--cw-audio-bar':'#fff5'
  };
  var THEME_LIGHT = {
    '--cw-bg':'#ffffff','--cw-bg2':'#f8fafc',
    '--cw-border':'#0001','--cw-border2':'#0002',
    '--cw-text':'#0f172a','--cw-text2':'#1e293b','--cw-text3':'#475569','--cw-text4':'#94a3b8',
    '--cw-input-bg':'#0001','--cw-recv-bg':'#f1f5f9','--cw-recv-text':'#1e293b',
    '--cw-greet-bg':'#f1f5f9','--cw-scroll':'#0002','--cw-shadow':'#0002',
    '--cw-powered':'#94a3b8','--cw-powered-a':'#64748b',
    '--cw-audio-sent-bg':'#0001','--cw-audio-play-bg':'#0002',
    '--cw-audio-play-color':'#1e293b','--cw-audio-bar':'#0003'
  };
  function themeVars(obj) {
    var s = '';
    for (var k in obj) s += k + ':' + obj[k] + ';';
    return s;
  }

  // ── Inject styles ────────────────────────────────────────────────────────────
  var style = document.createElement('style');
  var darkVars = themeVars(THEME_DARK);
  var lightVars = themeVars(THEME_LIGHT);
  style.textContent = [
    '#chatr-widget-panel[data-chatr-theme="dark"]{' + darkVars + '}',
    '#chatr-widget-panel[data-chatr-theme="light"]{' + lightVars + '}',
    '@media (prefers-color-scheme:dark){#chatr-widget-panel[data-chatr-theme="auto"]{' + darkVars + '}}',
    '@media (prefers-color-scheme:light){#chatr-widget-panel[data-chatr-theme="auto"]{' + lightVars + '}}',
    '#chatr-widget-panel[data-chatr-theme="auto"]{' + darkVars + '}',
    // ── Component styles (use tokens) ───────────────────────────────────────
    '#chatr-widget-btn{',
      'position:fixed;bottom:24px;right:24px;z-index:2147483647;',
      'width:56px;height:56px;border-radius:50%;border:none;cursor:pointer;',
      'background:' + ACCENT + ';color:#fff;font-size:24px;',
      'box-shadow:0 4px 16px #0005;',
      'display:flex;align-items:center;justify-content:center;',
      'transition:transform .2s,box-shadow .2s;',
    '}',
    '#chatr-widget-btn:hover{transform:scale(1.1);box-shadow:0 6px 24px #0006}',
    '#chatr-widget-btn.is-open{transform:none}',
    '#chatr-widget-btn.is-open:hover{transform:scale(1.06)}',
    '.chatr-launcher-icon{position:absolute;display:flex;align-items:center;justify-content:center;transition:opacity .18s ease,transform .22s cubic-bezier(.2,.8,.2,1)}',
    '.chatr-launcher-chevron{opacity:0;transform:rotate(-90deg) scale(.7)}',
    '#chatr-widget-btn.is-open .chatr-launcher-chat{opacity:0;transform:rotate(90deg) scale(.7)}',
    '#chatr-widget-btn.is-open .chatr-launcher-chevron{opacity:1;transform:rotate(0) scale(1)}',
    '#chatr-widget-badge{',
      'position:absolute;top:-4px;right:-4px;',
      'background:#ef4444;color:#fff;font-size:11px;font-weight:700;',
      'border-radius:10px;min-width:18px;height:18px;',
      'display:flex;align-items:center;justify-content:center;padding:0 4px;',
      'font-family:sans-serif;',
    '}',
    '#chatr-widget-panel{',
      'position:fixed;bottom:92px;right:24px;z-index:2147483646;',
      'width:360px;max-width:calc(100vw - 48px);',
      'height:520px;max-height:calc(100vh - 120px);',
      'background:var(--cw-bg);border-radius:16px;',
      'box-shadow:0 8px 40px var(--cw-shadow);',
      'display:flex;flex-direction:column;overflow:hidden;',
      'font-family:system-ui,sans-serif;',
      'border:1px solid var(--cw-border);',
      'opacity:0;transform:translateY(12px) scale(.97);',
      'transition:opacity .25s,transform .25s,background .2s,border-color .2s;pointer-events:none;',
    '}',
    '#chatr-widget-panel.open{opacity:1;transform:none;pointer-events:all}',
    /* Header — always uses gradient, text always white */
    '#chatr-w-header{',
      'background:linear-gradient(135deg,' + ACCENT + ','+ ACCENT2 +');',
      'padding:14px 16px;display:flex;align-items:center;gap:10px;flex-shrink:0;',
    '}',
    '#chatr-w-header-avatar{',
      'width:42px;height:42px;border-radius:50%;object-fit:cover;',
      'border:2px solid #fff6;flex-shrink:0;',
      'background:#fff3;display:flex;align-items:center;',
      'justify-content:center;font-size:18px;color:#fff;font-weight:700;overflow:hidden;',
    '}',
    '#chatr-w-header-info{flex:1;min-width:0}',
    '#chatr-w-header-name{color:#fff;font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#chatr-w-header-status{color:#fffb;font-size:12px;display:flex;align-items:center;gap:4px}',
    '.chatr-status-dot{width:7px;height:7px;border-radius:50%;background:#4ade80;flex-shrink:0}',
    '#chatr-w-close{background:none;border:none;color:#fffc;cursor:pointer;font-size:20px;padding:4px;line-height:1;flex-shrink:0}',
    '#chatr-w-close:hover{color:#fff}',
    '#chatr-w-end-btn{',
      'background:#0004;border:1px solid #fff4;',
      'color:#fffe;cursor:pointer;font-size:11px;font-weight:600;',
      'font-family:inherit;letter-spacing:.4px;text-transform:uppercase;',
      'border-radius:20px;padding:4px 12px;flex-shrink:0;',
      'transition:background .2s,border-color .2s,color .2s;white-space:nowrap;',
    '}',
    '#chatr-w-end-btn:hover{background:#dc2626b3;border-color:#dc2626cc;color:#fff}',
    /* Body */
    '#chatr-w-body{flex:1;overflow-y:auto;overflow-x:hidden;padding:16px;display:flex;flex-direction:column;gap:12px;background:var(--cw-bg)}',
    '#chatr-w-body::-webkit-scrollbar{width:4px}',
    '#chatr-w-body::-webkit-scrollbar-track{background:transparent}',
    '#chatr-w-body::-webkit-scrollbar-thumb{background:var(--cw-scroll);border-radius:2px}',
    /* Intro phase */
    '#chatr-w-intro{display:flex;flex-direction:column;gap:16px;padding:8px 0}',
    '#chatr-w-greeting{background:var(--cw-greet-bg);border-radius:12px;padding:14px;color:var(--cw-text2);font-size:14px;line-height:1.5}',
    '.chatr-field{display:flex;flex-direction:column;gap:6px}',
    '.chatr-label{color:var(--cw-text3);font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em}',
    '.chatr-input{',
      'background:var(--cw-input-bg);border:1px solid var(--cw-border2);',
      'border-radius:8px;padding:10px 12px;color:var(--cw-text);font-size:16px;',
      'outline:none;transition:border-color .2s;width:100%;box-sizing:border-box;font-family:inherit;resize:none;',
    '}',
    '.chatr-input:focus{border-color:' + ACCENT + '}',
    '.chatr-input::placeholder{color:var(--cw-text4)}',
    '.chatr-btn{background:' + ACCENT + ';color:#fff;border:none;border-radius:8px;padding:11px;font-size:14px;font-weight:600;cursor:pointer;transition:opacity .2s;font-family:inherit}',
    '.chatr-btn:hover{opacity:.9}',
    '.chatr-btn:disabled{opacity:.5;cursor:not-allowed}',
    '.chatr-details-backdrop{position:absolute;inset:0;z-index:20;background:#020617c7;display:flex;align-items:center;justify-content:center;padding:18px;box-sizing:border-box}',
    '.chatr-details-dialog{width:100%;max-width:340px;background:var(--cw-bg2);border:1px solid var(--cw-border2);border-radius:14px;padding:18px;box-sizing:border-box;box-shadow:0 12px 40px #0006}',
    '.chatr-details-dialog h3{margin:0 0 6px;color:var(--cw-text);font-size:17px}',
    '.chatr-details-dialog p{margin:0 0 16px;color:var(--cw-text3);font-size:13px;line-height:1.45}',
    '.chatr-details-actions{display:flex;gap:8px;margin-top:14px}',
    '.chatr-details-actions button{flex:1}',
    '.chatr-details-cancel{background:transparent;color:var(--cw-text3);border:1px solid var(--cw-border2);border-radius:8px;padding:11px;font-family:inherit;cursor:pointer}',
    /* Chat phase */
    '.chatr-msg{display:flex;gap:8px;max-width:88%;min-width:0}',
    '.chatr-msg.audio-msg{width:80%;max-width:88%}',
    '.chatr-msg.sent{align-self:flex-end;flex-direction:row-reverse}',
    '.chatr-msg.recv{align-self:flex-start}',
    '.chatr-msg-avatar{',
      'width:28px;height:28px;border-radius:50%;flex-shrink:0;',
      'background:linear-gradient(135deg,' + ACCENT + ','+ ACCENT2 +');',
      'display:flex;align-items:center;justify-content:center;',
      'color:#fff;font-size:11px;font-weight:700;overflow:hidden;align-self:flex-end;',
    '}',
    '.chatr-msg-bubble{padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.45;max-width:100%;word-wrap:break-word}',
    '.chatr-msg.sent .chatr-msg-bubble{background:' + ACCENT + ';color:#fff;border-bottom-right-radius:4px}',
    '.chatr-msg.recv .chatr-msg-bubble{background:var(--cw-recv-bg);color:var(--cw-recv-text);border-bottom-left-radius:4px}',
    '.chatr-msg-time{font-size:10px;color:var(--cw-text4);margin-top:3px;text-align:right}',
    '.chatr-msg.recv .chatr-msg-time{text-align:left}',
    '.chatr-typing{display:flex;align-items:center;gap:4px;padding:10px 12px;background:var(--cw-recv-bg);border-radius:14px;border-bottom-left-radius:4px;align-self:flex-start}',
    '.chatr-typing span{width:6px;height:6px;border-radius:50%;background:var(--cw-text3);animation:chatr-bounce .9s infinite;display:inline-block}',
    '.chatr-typing span:nth-child(2){animation-delay:.2s}',
    '.chatr-typing span:nth-child(3){animation-delay:.4s}',
    '@keyframes chatr-bounce{0%,60%,100%{transform:translateY(0)}30%{transform:translateY(-6px)}}',
    '@keyframes chatr-spinner{to{transform:rotate(360deg)}}',
    '.chatr-spin{display:inline-block;width:12px;height:12px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:chatr-spinner .7s linear infinite}',
    '.chatr-ico{display:inline-block;background:currentColor;mask-size:contain;mask-repeat:no-repeat;mask-position:center}',
    /* Footer / input */
    '#chatr-w-footer{padding:10px 12px;border-top:1px solid var(--cw-border);background:var(--cw-bg);display:flex;gap:8px;align-items:center;flex-shrink:0}',
    '#chatr-w-input{',
      'flex:1;background:var(--cw-input-bg);border:1px solid var(--cw-border2);',
      'border-radius:20px;padding:10px 14px;color:var(--cw-text);font-size:16px;',
      'outline:none;resize:none;max-height:100px;overflow-y:auto;scrollbar-width:none;font-family:inherit;line-height:1.4;transition:border-color .2s;',
    '}',
    // Embedded host pages can apply smaller fonts to form controls.
    '@media (any-pointer:coarse){#chatr-widget-panel .chatr-input,#chatr-widget-panel #chatr-w-input{font-size:max(16px,1rem,1em)!important}}',
    '#chatr-w-input::-webkit-scrollbar{display:none}',
    '#chatr-w-input:focus{border-color:' + ACCENT + '}',
    '#chatr-w-input::placeholder{color:var(--cw-text4)}',
    '#chatr-w-attach{width:40px;height:40px;background:var(--cw-input-bg);border:1px solid var(--cw-border2);border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:background .2s,border-color .2s;color:var(--cw-text3);font-size:16px;padding:0}',
    '#chatr-w-attach:hover{background:var(--cw-bg2);border-color:' + ACCENT + ';color:' + ACCENT + '}',
    '#chatr-w-send{width:40px;height:40px;background:' + ACCENT + ';color:#fff;border:none;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:opacity .2s}',
    '#chatr-w-send:hover{opacity:.9}',
    '#chatr-w-send:disabled{opacity:.4;cursor:not-allowed}',
    '#chatr-w-file-input{display:none}',
    '.chatr-file-bubble{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--cw-bg2);border:1px solid var(--cw-border2);border-radius:10px;font-size:13px;max-width:240px}',
    '.chatr-file-icon{flex-shrink:0;width:36px;line-height:0}',
    '.chatr-file-info{min-width:0}',
    '.chatr-file-name{color:var(--cw-text);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:150px}',
    '.chatr-file-size{color:var(--cw-text4);font-size:11px}',
    '.chatr-img-bubble{max-width:200px;border-radius:10px;display:block;cursor:pointer}',
    '.chatr-video-bubble{width:100%;max-width:260px;border-radius:10px;display:block;cursor:default;background:#000}',
    '#chatr-lb{background:#000;border:0}',
    '#chatr-lb::backdrop{background:#000}',
    '.chatr-text-clip{overflow:hidden;position:relative;transition:max-height .35s ease}',
    '.chatr-text-fade{position:absolute;bottom:0;left:0;right:0;height:60px;pointer-events:none}',
    '.chatr-msg.sent .chatr-text-fade{background:linear-gradient(to bottom,transparent,' + ACCENT + ')}',
    '.chatr-msg.recv .chatr-text-fade{background:linear-gradient(to bottom,transparent,var(--cw-recv-bg))}',
    '.chatr-read-more{display:block;margin:6px auto 0;cursor:pointer;font-size:10px;font-weight:600;padding:3px 12px;border-radius:12px;text-align:center;transition:background .15s}',
    '.chatr-msg.sent .chatr-read-more{color:#fffe;background:#fff2;border:1px solid #fff4}',
    '.chatr-msg.sent .chatr-read-more:hover{background:#fff3}',
    '.chatr-msg.recv .chatr-read-more{color:var(--cw-text);background:#8080801a;border:1px solid #80808033}',
    '.chatr-msg.recv .chatr-read-more:hover{background:#8080802e}',
    '.chatr-system-msg{text-align:center;color:var(--cw-text4);font-size:12px;padding:4px 0}',
    '#chatr-w-powered{text-align:center;font-size:10px;color:var(--cw-powered);padding:4px 0 8px;flex-shrink:0;background:var(--cw-bg)}',
    '#chatr-w-powered a{color:var(--cw-powered-a);text-decoration:none}',
    '#chatr-w-powered a:hover{color:var(--cw-text4)}',
    '@media (max-width:600px){',
      '#chatr-widget-panel{inset:0;bottom:auto;right:auto;width:100vw;max-width:none;height:100dvh;max-height:none;border-radius:0;border:0}',
      '#chatr-widget-panel.open{z-index:2147483647}',
      '#chatr-widget-btn{bottom:16px;right:16px}',
      '#chatr-w-header{padding-top:max(14px,env(safe-area-inset-top));}',
    '}',
    /* Audio player */
    '.chatr-audio{display:flex;flex-direction:column;gap:4px;width:100%;box-sizing:border-box;padding:8px 10px;border-radius:14px;background:var(--cw-recv-bg);overflow:hidden}',
    '.chatr-msg.sent .chatr-audio{background:var(--cw-audio-sent-bg)}',
    '.chatr-audio-controls{display:flex;align-items:center;gap:8px;width:100%;min-width:0}',
    '.chatr-audio-play{width:40px;height:40px;border-radius:50%;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:12px;background:var(--cw-audio-play-bg);color:var(--cw-audio-play-color);transition:opacity .2s}',
    '.chatr-audio-play:hover{opacity:.8}',
    '.chatr-audio-play:disabled{opacity:.4;cursor:not-allowed}',
    '.chatr-audio-canvas{flex:1;min-width:0;height:36px;min-height:36px;cursor:pointer;display:block}',
    '.chatr-audio-bottom{display:flex;justify-content:space-between;font-size:10px;color:var(--cw-text4);padding:0 2px}',
    /* Code blocks */
    '.chatr-code-block{margin:4px 0;border-radius:8px;overflow:hidden;background:#0d1117;border:1px solid #fff1;font-size:12px;color:#e6edf3;width:100%;box-sizing:border-box}',
    '.chatr-code-header{display:flex;align-items:center;justify-content:space-between;padding:4px 10px;background:#161b22;border-bottom:1px solid #fff1;user-select:none}',
    '.chatr-code-lang{font-size:10px;font-weight:600;color:#7d8590;text-transform:lowercase;letter-spacing:.5px}',
    '.chatr-code-copy{background:none;border:none;cursor:pointer;color:#7d8590;font-size:10px;padding:2px 4px;border-radius:4px;transition:color .15s}',
    '.chatr-code-copy:hover{color:#e6edf3}',
    '.chatr-code-pre{margin:0;padding:10px;overflow-x:auto;white-space:pre;font-family:ui-monospace,monospace;font-size:12px;line-height:1.5}',
    '.chatr-tok-comment{color:#8b949e}',
    '.chatr-tok-string{color:#a5d6ff}',
    '.chatr-tok-keyword{color:#ff7b72}',
    '.chatr-tok-number{color:#79c0ff}',
    '.chatr-tok-operator{color:#ff7b72}',
    '.chatr-tok-punctuation{color:#c9d1d9}',
    '.chatr-tok-plain{color:#e6edf3}',
  ].join('');
  document.head.append(style);


  // ── Build DOM ────────────────────────────────────────────────────────────────
  var btn = document.createElement('button');
  btn.id = 'chatr-widget-btn';

  var badge = document.createElement('span');
  badge.id = 'chatr-widget-badge';
  badge.style.display = 'none';

  function setLauncherState(open) {
    if (!btn.querySelector('.chatr-launcher-icon')) {
      btn.innerHTML = '<span class="chatr-launcher-icon chatr-launcher-chat">' + ico('chat', 26) + '</span>' +
        '<span class="chatr-launcher-icon chatr-launcher-chevron">' + ico('chevron', 26) + '</span>';
      btn.append(badge);
    }
    btn.classList.toggle('is-open', open);
    var label = open ? 'Minimise chat' : 'Open support chat';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }

  setLauncherState(!!state.open);

  var panel = document.createElement('div');
  panel.id = 'chatr-widget-panel';
  panel.setAttribute('data-chatr-theme', THEME);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', TITLE);
  panel.innerHTML = [
    '<div id="chatr-w-header">',
      '<div id="chatr-w-header-avatar" aria-hidden="true"></div>',
      '<div id="chatr-w-header-info">',
        '<div id="chatr-w-header-name">' + escHtml(TITLE) + '</div>',
        '<div id="chatr-w-header-status"><span class="chatr-status-dot"></span><span id="chatr-w-status-text">Loading…</span></div>',
      '</div>',
      '<button id="chatr-w-end-btn" style="display:none" aria-label="End chat">End Chat</button>',
      '<button id="chatr-w-close" aria-label="Minimise chat">' + ico('chevron', 22) + '</button>',
    '</div>',
    '<div id="chatr-w-body" role="log" aria-live="polite"></div>',
    '<div id="chatr-w-footer" style="display:none">',
      '<input type="file" id="chatr-w-file-input" accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip,.mp3,.mp4" aria-label="Attach file"/>',
      '<button id="chatr-w-attach" aria-label="Attach file" title="Attach file">' + ico('attach', 18) + '</button>',
      '<textarea id="chatr-w-input" placeholder="Type a message…" rows="1" aria-label="Message input"></textarea>',
      '<button id="chatr-w-send" aria-label="Send message" disabled>' + ico('send', 15) + '</button>',
    '</div>',
    '<div id="chatr-w-powered"><a href="https://chatr-app.online" target="_blank" rel="noopener">Powered by Chatr</a></div>',
  ].join('');

  document.body.append(btn);
  document.body.append(panel);

  // Restore the visual open state immediately. The support-agent request and
  // socket reconnect are asynchronous; waiting for either one made the first
  // click after a refresh appear to do nothing.
  if (state.open) {
    panel.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
  }

  // Element refs
  var elBody       = document.getElementById('chatr-w-body');
  var elFooter     = document.getElementById('chatr-w-footer');
  var elInput      = document.getElementById('chatr-w-input');
  var elSend       = document.getElementById('chatr-w-send');
  var elAttach     = document.getElementById('chatr-w-attach');
  var elFileInput  = document.getElementById('chatr-w-file-input');
  var elAvatar     = document.getElementById('chatr-w-header-avatar');
  var elName       = document.getElementById('chatr-w-header-name');
  var elStatusTxt  = document.getElementById('chatr-w-status-text');
  var elClose      = document.getElementById('chatr-w-close');
  var elEndBtn     = document.getElementById('chatr-w-end-btn');

  // ── Theme-change listener for canvas redraws ────────────────────────────────
  var _audioRedrawCallbacks = [];
  if (typeof window.matchMedia === 'function') {
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        for (var i = 0; i < _audioRedrawCallbacks.length; i++) _audioRedrawCallbacks[i]();
      });
    } catch (e) { /* older browsers */ }
  }

  // ── Utility helpers ──────────────────────────────────────────────────────────
  function firstName(name) {
    if (!name) return '';
    return name.trim().split(/\s+/)[0];
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ── Code block support ───────────────────────────────────────────────────────

  var CODE_KEYWORDS = new Set('const let var function return if else for while do switch case break continue class extends new this super import export default from async await try catch finally throw typeof instanceof in of void delete static get set def lambda pass None True False and or not yield assert except elif fn use trait match func go chan map range select package null undefined true false'.split(' '));

  function tokeniseCode(code) {
    var tokens = [];
    var i = 0;
    while (i < code.length) {
      // single-line comment //
      if (code[i] === '/' && code[i+1] === '/') {
        var end = code.indexOf('\n', i);
        var val = end === -1 ? code.slice(i) : code.slice(i, end);
        tokens.push({ t: 'comment', v: val }); i += val.length; continue;
      }
      // hash comment #
      if (code[i] === '#') {
        var end2 = code.indexOf('\n', i);
        var val2 = end2 === -1 ? code.slice(i) : code.slice(i, end2);
        tokens.push({ t: 'comment', v: val2 }); i += val2.length; continue;
      }
      // block comment /* */
      if (code[i] === '/' && code[i+1] === '*') {
        var end3 = code.indexOf('*/', i+2);
        var val3 = end3 === -1 ? code.slice(i) : code.slice(i, end3+2);
        tokens.push({ t: 'comment', v: val3 }); i += val3.length; continue;
      }
      // template literal
      if (code[i] === '`') {
        var j = i+1;
        while (j < code.length && code[j] !== '`') { if (code[j] === '\\') j++; j++; }
        tokens.push({ t: 'string', v: code.slice(i, j+1) }); i = j+1; continue;
      }
      // string ' or "
      if (code[i] === '"' || code[i] === "'") {
        var q = code[i], j2 = i+1;
        while (j2 < code.length && code[j2] !== q) { if (code[j2] === '\\') j2++; j2++; }
        tokens.push({ t: 'string', v: code.slice(i, j2+1) }); i = j2+1; continue;
      }
      // number
      if (/[0-9]/.test(code[i])) {
        var j3 = i;
        while (j3 < code.length && /[0-9._xXa-fA-FnN]/.test(code[j3])) j3++;
        tokens.push({ t: 'number', v: code.slice(i, j3) }); i = j3; continue;
      }
      // word
      if (/[a-zA-Z_$]/.test(code[i])) {
        var j4 = i+1;
        while (j4 < code.length && /[a-zA-Z0-9_$]/.test(code[j4])) j4++;
        var word = code.slice(i, j4);
        tokens.push({ t: CODE_KEYWORDS.has(word) ? 'keyword' : 'plain', v: word });
        i = j4; continue;
      }
      // operator
      if (/[=!<>+\-*/%&|^~?:]/.test(code[i])) {
        tokens.push({ t: 'operator', v: code[i] }); i++; continue;
      }
      // punctuation
      if (/[{}()[\];,.]/.test(code[i])) {
        tokens.push({ t: 'punctuation', v: code[i] }); i++; continue;
      }
      tokens.push({ t: 'plain', v: code[i] }); i++;
    }
    return tokens;
  }

  function parseCodeBlocks(text) {
    var segments = [];
    var lines = text.split('\n');
    var inCode = false, lang = '', codeLines = [], textLines = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i], trimmed = line.trim();
      if (!inCode) {
        var inlineMatch = trimmed.match(/^(`{3,})(.+?)\1\s*$/);
        if (inlineMatch) {
          if (textLines.length) segments.push({ kind: 'text', content: textLines.join('\n') });
          textLines = [];
          segments.push({ kind: 'code', lang: 'code', content: inlineMatch[2].trim() });
        } else if (/^`{3,}/.test(trimmed)) {
          if (textLines.length) segments.push({ kind: 'text', content: textLines.join('\n') });
          textLines = [];
          lang = trimmed.replace(/^`+/, '').trim();
          inCode = true;
        } else { textLines.push(line); }
      } else {
        if (/^`{2,}\s*$/.test(trimmed)) {
          segments.push({ kind: 'code', lang: lang || 'code', content: codeLines.join('\n') });
          codeLines = []; lang = ''; inCode = false;
        } else { codeLines.push(line); }
      }
    }
    if (inCode) {
      if (codeLines.length) segments.push({ kind: 'code', lang: lang || 'code', content: codeLines.join('\n') });
      else if (lang) segments.push({ kind: 'code', lang: 'code', content: lang });
      codeLines = []; lang = '';
    }
    if (textLines.length) segments.push({ kind: 'text', content: textLines.join('\n') });
    return segments;
  }

  function renderCodeBlockEl(lang, content) {
    var block = document.createElement('div');
    block.className = 'chatr-code-block';
    // header
    var header = document.createElement('div');
    header.className = 'chatr-code-header';
    var langEl = document.createElement('span');
    langEl.className = 'chatr-code-lang';
    langEl.textContent = lang;
    var copyBtn = document.createElement('button');
    copyBtn.className = 'chatr-code-copy';
    copyBtn.textContent = ICO_COPY + ' Copy';
    copyBtn.onclick = function(e) {
      e.stopPropagation();
      navigator.clipboard.writeText(content).then(function() {
        copyBtn.textContent = ICO_CHECK + ' Copied!';
        setTimeout(function() { copyBtn.textContent = ICO_COPY + ' Copy'; }, 2000);
      });
    };
    header.append(langEl);
    header.append(copyBtn);
    // code body
    var pre = document.createElement('pre');
    pre.className = 'chatr-code-pre';
    var code = document.createElement('code');
    code.className = 'chatr-code-body';
    var tokens = tokeniseCode(content);
    for (var i = 0; i < tokens.length; i++) {
      var span = document.createElement('span');
      span.className = 'chatr-tok-' + tokens[i].t;
      span.textContent = tokens[i].v;
      code.append(span);
    }
    pre.append(code);
    block.append(header);
    block.append(pre);
    return block;
  }

  function formatTime(d) {
    d = d ? new Date(d) : new Date();
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function scrollBottom() {
    elBody.scrollTop = elBody.scrollHeight;
  }

  // Scroll to bottom and keep retrying until scrollHeight stops growing.
  // This handles the race condition where images / file cards haven't
  // finished laying out yet when the first scroll fires.
  function scrollBottomHard() {
    var attempts = 0;
    var last = -1;
    function tryScroll() {
      elBody.scrollTop = elBody.scrollHeight;
      var current = elBody.scrollHeight;
      if (current !== last && attempts < 20) {
        last = current;
        attempts++;
        setTimeout(tryScroll, 50);
      }
    }
    tryScroll();
  }

  function persist(chatOnly) {
    if (DEV_MODE) return;
    if (chatOnly && state.phase !== 'chat') return;
    store.set({
      guestId:   state.guestId,
      token:     state.token,
      guestName: state.guestName,
      phase: state.phase,
      messages:  state.messages.slice(-100),
      open:      state.open,
    });
  }

  function updateBadge() {
    if (state.unread > 0 && !state.open) {
      badge.textContent = state.unread > 9 ? '9+' : state.unread;
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  }

  function buildAvatarUrl(imgSrc) {
    if (!imgSrc) return null;
    // Already a full URL
    if (/^https?:\/\//.test(imgSrc)) return imgSrc;
    // Relative path — prefix with API_URL
    return API_URL + '/' + imgSrc.replace(/^\//, '');
  }

  function resolveAssetUrl(src) {
    if (!src) return '';
    if (/^(https?:|blob:|data:)/.test(src)) return src;
    return API_URL + '/' + String(src).replace(/^\//, '');
  }

  function setAvatarContent(imgSrc, name) {
    var url = buildAvatarUrl(imgSrc);
    if (url) {
      var img = document.createElement('img');
      img.src = url;
      img.style.cssText = AVATAR_IMG_CSS;
      img.onerror = function () { elAvatar.textContent = '?'; };
      elAvatar.innerHTML = '';
      elAvatar.append(img);
    } else {
      elAvatar.innerHTML = '';
      elAvatar.textContent = '?';
    }
  }

  // ── Render intro form ────────────────────────────────────────────────────────
  function renderIntro() {
    elEndBtn.style.display = 'none';

    if (!state.supportOnline) {
      renderOfflineForm();
      return;
    }

    elBody.innerHTML = [
      '<div id="chatr-w-intro">',
        '<div id="chatr-w-greeting">' + escHtml(GREETING) + '</div>',
        '<div class="chatr-field">',
          '<label class="chatr-label" for="chatr-w-name-input">Your first name</label>',
          '<input class="chatr-input" id="chatr-w-name-input" type="text" placeholder="What should we call you?" autocomplete="given-name" maxlength="60"/>',
        '</div>',
        '<div class="chatr-field">',
          '<label class="chatr-label" for="chatr-w-email-input">Email address</label>',
          '<input class="chatr-input" id="chatr-w-email-input" type="email" placeholder="So we can follow up with you" autocomplete="email" maxlength="255"/>',
        '</div>',
        '<div class="chatr-field">',
          '<label class="chatr-label" for="chatr-w-first-msg">What can we help with?</label>',
          '<textarea class="chatr-input" id="chatr-w-first-msg" placeholder="Tell us what\'s on your mind…" rows="3" maxlength="1000"></textarea>',
        '</div>',
        '<button class="chatr-btn" id="chatr-w-start-btn">Start Chat &rarr;</button>',
      '</div>',
    ].join('');

    var nameInput  = document.getElementById('chatr-w-name-input');
    var emailInput = document.getElementById('chatr-w-email-input');
    var msgInput   = document.getElementById('chatr-w-first-msg');
    var startBtn   = document.getElementById('chatr-w-start-btn');

    function tryStart() {
      var name  = nameInput.value.trim();
      var email = emailInput.value.trim();
      var msg   = msgInput.value.trim();
      if (!name)  { nameInput.focus(); return; }
      if (!email) { emailInput.focus(); return; }
      if (!msg)   { msgInput.focus();  return; }
      stopVisitorTyping();
      startBtn.disabled = true;
      startBtn.textContent = 'Connecting…';
      startSession(name, msg, email);
    }

    bindVisitorTyping(msgInput);
    on(startBtn,'click', tryStart);
    on(msgInput,'keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); tryStart(); }
    });

    if (nameInput) nameInput.focus();
  }

  // ── Render offline form (agent unavailable) ────────────────────────────────
  function renderOfflineForm() {
    elBody.innerHTML = [
      '<div id="chatr-w-intro">',
        '<div class="chatr-field">',
          '<label class="chatr-label" for="chatr-w-name-input">Your name</label>',
          '<input class="chatr-input" id="chatr-w-name-input" type="text" placeholder="What should we call you?" autocomplete="given-name" maxlength="60"/>',
        '</div>',
        '<div class="chatr-field">',
          '<label class="chatr-label" for="chatr-w-email-input">Email address</label>',
          '<input class="chatr-input" id="chatr-w-email-input" type="email" placeholder="We\'ll reply to this address" autocomplete="email" maxlength="255"/>',
        '</div>',
        '<div class="chatr-field">',
          '<label class="chatr-label" for="chatr-w-first-msg">Your message</label>',
          '<textarea class="chatr-input" id="chatr-w-first-msg" placeholder="Tell us what you need help with…" rows="3" maxlength="1000"></textarea>',
        '</div>',
        '<button class="chatr-btn" id="chatr-w-start-btn">Send Message</button>',
      '</div>',
    ].join('');

    var nameInput  = document.getElementById('chatr-w-name-input');
    var emailInput = document.getElementById('chatr-w-email-input');
    var msgInput   = document.getElementById('chatr-w-first-msg');
    var sendBtn    = document.getElementById('chatr-w-start-btn');

    function trySubmit() {
      var name  = nameInput.value.trim();
      var email = emailInput.value.trim();
      var msg   = msgInput.value.trim();
      if (!name)  { nameInput.focus(); return; }
      if (!email) { emailInput.focus(); return; }
      if (!msg)   { msgInput.focus();  return; }
      stopVisitorTyping();
      sendBtn.disabled = true;
      sendBtn.textContent = 'Sending…';

      fetch(API_URL + '/api/widget/offline-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestName: name, contactEmail: email, message: msg, context: gatherVisitorContext() }),
      })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.success) {
          var autoReplyHtml = data.autoReply
            ? '<div style="margin-top:0.85rem;padding:0.65rem 0.75rem;border-radius:10px;background:var(--cw-recv-bg);color:var(--cw-recv-text);text-align:left;font-size:0.78rem;line-height:1.4">' + escHtml(data.autoReply) + '</div>'
            : '';
          elBody.innerHTML = [
            '<div id="chatr-w-intro" style="text-align:center">',
              '<div style="font-size:2rem;margin-bottom:0.75rem">&#x2709;</div>',
              '<div id="chatr-w-greeting">Message sent!</div>',
              '<div style="font-size:0.8rem;opacity:0.7;margin-top:0.5rem">We\'ll get back to you at <strong>' + escHtml(email) + '</strong></div>',
              autoReplyHtml,
            '</div>',
          ].join('');
        } else {
          sendBtn.disabled = false;
          sendBtn.textContent = 'Send Message';
          showSystemMsg(data.error || 'Something went wrong. Please try again.');
        }
      })
      .catch(function () {
        sendBtn.disabled = false;
        sendBtn.textContent = 'Send Message';
        showSystemMsg('Could not send message. Please try again.');
      });
    }

    bindVisitorTyping(msgInput);
    on(sendBtn,'click', trySubmit);
    on(msgInput,'keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); trySubmit(); }
    });

    if (nameInput) nameInput.focus();
  }

  function showDetailsRequestDialog() {
    if (!state.token || document.getElementById('chatr-w-details-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'chatr-w-details-backdrop';
    backdrop.className = 'chatr-details-backdrop';
    backdrop.innerHTML = [
      '<form class="chatr-details-dialog">',
        '<h3>Could we get your details?</h3>',
        '<p>Our support team would like to know how to follow up with you.</p>',
        '<div class="chatr-field"><label class="chatr-label" for="chatr-details-name">First name</label><input class="chatr-input" id="chatr-details-name" autocomplete="given-name" maxlength="60" required /></div>',
        '<div class="chatr-field"><label class="chatr-label" for="chatr-details-email">Email address</label><input class="chatr-input" id="chatr-details-email" type="email" autocomplete="email" maxlength="255" /></div>',
        '<div class="chatr-field"><label class="chatr-label" for="chatr-details-phone">Mobile number</label><input class="chatr-input" id="chatr-details-phone" type="tel" autocomplete="tel" maxlength="40" /></div>',
        '<div class="chatr-details-actions"><button type="button" class="chatr-details-cancel">Not now</button><button type="submit" class="chatr-btn">Save details</button></div>',
      '</form>',
    ].join('');
    panel.append(backdrop);
    var form = backdrop.querySelector('form');
    var nameInput = document.getElementById('chatr-details-name');
    var emailInput = document.getElementById('chatr-details-email');
    var phoneInput = document.getElementById('chatr-details-phone');
    var submit = form.querySelector('button[type="submit"]');
    backdrop.querySelector('.chatr-details-cancel').addEventListener('click', function () {
      fetch(API_URL + '/api/widget/guest-details', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + state.token },
        body: JSON.stringify({ dismiss: true }),
      }).catch(function () {});
      backdrop.remove();
    });
    on(form,'submit', function (event) {
      event.preventDefault();
      var firstName = nameInput.value.trim();
      var email = emailInput.value.trim();
      var phoneNumber = phoneInput.value.trim();
      if (!firstName) { nameInput.focus(); return; }
      if (!email && !phoneNumber) { emailInput.focus(); return; }
      submit.disabled = true;
      submit.textContent = 'Saving…';
      fetch(API_URL + '/api/widget/guest-details', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + state.token },
        body: JSON.stringify({ firstName: firstName, email: email, phoneNumber: phoneNumber }),
      })
        .then(function (response) { return response.ok ? response.json() : response.json().then(function (data) { throw new Error(data.error || 'Could not save details'); }); })
        .then(function (data) {
          state.guestName = data.guest && data.guest.displayName ? data.guest.displayName : firstName;
          persist();
          emitVisitorContext(true);
          backdrop.remove();
          showSystemMsg('Thanks — your details have been saved.');
        })
        .catch(function () {
          submit.disabled = false;
          submit.textContent = 'Save details';
        });
    });
    nameInput.focus();
  }

  // ── Render a single message bubble ──────────────────────────────────────────
  function formatFileSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  var ICONS_URL = API_URL + '/widget/icons/';
  function fileIcon(mime) {
    var t = 'file';
    if (mime) {
      if (mime.startsWith('image/')) t = 'img';
      else if (mime.startsWith('audio/')) t = 'audio';
      else if (mime.startsWith('video/')) t = 'video';
      else if (mime.includes('pdf')) t = 'pdf';
      else if (mime.includes('word') || mime.includes('document')) t = 'doc';
      else if (mime.includes('sheet') || mime.includes('excel')) t = 'xls';
      else if (mime.includes('zip') || mime.includes('rar')) t = 'zip';
    }
    return '<img src="' + ICONS_URL + t + '.svg" width="36" height="44" alt="' + t + '" style="display:block">';
  }

  // ── Audio player (Canvas + Web Audio API, zero deps) ────────────────────────
  function renderAudioPlayer(msg, container, isSent) {
    var waveform = msg.waveformData || [];
    if (!waveform.length) {
      // Fallback placeholder waveform
      waveform = Array(50).fill(0).map(function(_, i) {
        return 0.2 + 0.6 * Math.abs(Math.sin(i / 50 * Math.PI * 8 + i * 0.3));
      });
    }

    var duration  = msg.duration || 0;
    var currentTime = 0;
    var isPlaying = false;
    var audioLoaded = false;

    // Build DOM
    var wrap = document.createElement('div');
    wrap.className = 'chatr-audio';

    var controls = document.createElement('div');
    controls.className = 'chatr-audio-controls';

    var playBtn = document.createElement('button');
    playBtn.className = 'chatr-audio-play';
    playBtn.disabled = true;
    playBtn.setAttribute('aria-label', 'Play voice message');
    playBtn.innerHTML = '<span class="chatr-spin"></span>';

    var canvas = document.createElement('canvas');
    canvas.className = 'chatr-audio-canvas';
    // No height/width attributes — drawWave sets them from getBoundingClientRect + DPR

    var bottom = document.createElement('div');
    bottom.className = 'chatr-audio-bottom';

    var timeEl = document.createElement('span');
    timeEl.textContent = '0:00 / ' + fmtSecs(duration);

    bottom.append(timeEl);

    controls.append(playBtn);
    controls.append(canvas);
    wrap.append(controls);
    wrap.append(bottom);
    container.append(wrap);

    // Audio element
    var audio = document.createElement('audio');
    audio.src = msg.content; // content = fileUrl after normaliseMsg
    audio.preload = 'auto';
    audio.playsInline = true;

    function fmtSecs(s) {
      if (!s || isNaN(s) || !isFinite(s)) return '0:00';
      var m = Math.floor(s / 60);
      var sec = Math.floor(s % 60);
      return m + ':' + (sec < 10 ? '0' : '') + sec;
    }


    var _inactiveBarColor = '';
    function getInactiveBarColor() {
      _inactiveBarColor = getComputedStyle(panel).getPropertyValue('--cw-audio-bar').trim() || '#fff5';
      return _inactiveBarColor;
    }

    function drawWave(freshMeasure) {
      if (freshMeasure) {
        canvas.style.width  = '';
        canvas.style.height = '';
        getInactiveBarColor();
      }
      var rect0 = canvas.getBoundingClientRect();
      var cssW = rect0.width  || canvas.offsetWidth;
      var cssH = rect0.height || canvas.offsetHeight || 36;
      if (cssW < 4) { requestAnimationFrame(function(){ drawWave(false); }); return; }
      var dpr = window.devicePixelRatio || 1;
      var newW = Math.round(cssW * dpr);
      var newH = Math.round(cssH * dpr);
      if (canvas.width !== newW)  canvas.width  = newW;
      if (canvas.height !== newH) canvas.height = newH;
      canvas.style.width  = cssW + 'px';
      canvas.style.height = cssH + 'px';
      var ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var bars = waveform.length;
      var gap  = 1;
      var barW = Math.max(1, (cssW - gap * (bars - 1)) / bars);
      var progress = duration > 0 ? currentTime / duration : 0;
      ctx.clearRect(0, 0, cssW, cssH);
      var barInactive = _inactiveBarColor || getInactiveBarColor();
      var progressX = progress * cssW;
      for (var i = 0; i < bars; i++) {
        var amp  = Math.max(waveform[i] || 0, 0.05);
        var barH = Math.round(amp * (cssH - 4));
        var x    = i * (barW + gap);
        var y    = (cssH - barH) / 2;
        var barCenter = x + barW / 2;
        var passed = progress > 0 && barCenter <= progressX;
        ctx.fillStyle = passed
          ? (isSent ? ACCENT : '#3b82f6')
          : barInactive;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(x, y, barW, barH, 1) : ctx.rect(x, y, barW, barH);
        ctx.fill();
      }
    }

    function updateUI() {
      timeEl.textContent = fmtSecs(currentTime) + ' / ' + fmtSecs(duration);
      drawWave(false);
    }

    on(canvas,'click', function(e) {
      if (!audioLoaded || duration <= 0) return;
      var rect = canvas.getBoundingClientRect();
      if (rect.width < 4) return;
      var clickRelative = e.clientX - rect.left;
      var pct = Math.max(0, Math.min(1, clickRelative / rect.width));
      audio.currentTime = pct * duration;
      currentTime = audio.currentTime;
      updateUI();
    });

    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function() { drawWave(true); });
      ro.observe(canvas);
    }

    // Play/pause
    on(playBtn,'click', function(e) {
      e.stopPropagation();
      if (!audioLoaded) return;
      if (isPlaying) {
        audio.pause();
      } else {
        audio.play().catch(function() {});
      }
    });

    function syncDuration() {
      var d = audio.duration;
      if (d && isFinite(d) && d > 0) duration = d;
    }

    var rafId = null;
    function startRAF() {
      if (rafId) return;
      (function tick() {
        if (!isPlaying) { rafId = null; return; }
        currentTime = audio.currentTime;
        syncDuration();
        drawWave(false);
        timeEl.textContent = fmtSecs(currentTime) + ' / ' + fmtSecs(duration);
        rafId = requestAnimationFrame(tick);
      })();
    }
    function stopRAF() {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    }

    on(audio,'loadedmetadata', syncDuration);

    on(audio,'canplay', function() {
      audioLoaded = true;
      syncDuration();
      playBtn.disabled = false;
      playBtn.innerHTML = ico('play', 12);
      updateUI();
      requestAnimationFrame(drawWave);
    });

    on(audio,'timeupdate', function() {
      currentTime = audio.currentTime;
      syncDuration();
      if (!isPlaying) updateUI();
    });

    on(audio,'play', function() {
      isPlaying = true;
      playBtn.innerHTML = ico('pause', 12);
      playBtn.setAttribute('aria-label', 'Pause voice message');
      startRAF();
    });

    on(audio,'pause', function() {
      isPlaying = false;
      stopRAF();
      playBtn.innerHTML = ico('play', 12);
      playBtn.setAttribute('aria-label', 'Play voice message');
      updateUI();
    });

    on(audio,'ended', function() {
      isPlaying = false;
      stopRAF();
      currentTime = 0;
      audio.currentTime = 0;
      playBtn.innerHTML = ico('play', 12);
      updateUI();
    });

    _audioRedrawCallbacks.push(function () { drawWave(true); });
    requestAnimationFrame(function() { drawWave(true); });
    audio.load();
  }


  var lightboxEl = document.createElement('dialog');
  lightboxEl.id = 'chatr-lb';
  lightboxEl.onclick = lightboxEl.close;
  panel.append(lightboxEl);

  function renderMessage(msg) {
    var isSent = msg.senderId === state.guestId;
    var wrap = document.createElement('div');
    wrap.className = 'chatr-msg ' + (isSent ? 'sent' : 'recv');
    wrap.setAttribute('data-msg-id', msg.id || '');

    var avatarHtml = '';
    if (!isSent) {
      var messageAvatar = buildAvatarUrl(state.supportAvatar || DEFAULT_PROFILE) || DEFAULT_PROFILE;
      avatarHtml = '<div class="chatr-msg-avatar" aria-hidden="true"><img src="' + escHtml(messageAvatar) + '" style="' + AVATAR_IMG_CSS + '"/></div>';
    }

    var isAudioMsg = msg.type === 'audio' || (msg.mimeType && msg.mimeType.startsWith('audio/'));
    var isVideoMsg = !isAudioMsg && (msg.type === 'video' || (msg.mimeType && msg.mimeType.startsWith('video/')));
    var isImageMsg = !isAudioMsg && !isVideoMsg && (msg.type === 'image' || (msg.mimeType && msg.mimeType.startsWith('image/')));
    var isFileMsg  = !isAudioMsg && !isVideoMsg && !isImageMsg && (msg.type === 'file' || (msg.fileName && msg.type !== 'text'));

    if (isAudioMsg) {
      // Build outer flex row with avatar + player
      wrap.classList.add('audio-msg');
      if (avatarHtml) wrap.innerHTML = avatarHtml;
      var playerCol = document.createElement('div');
      playerCol.style.cssText = 'display:flex;flex-direction:column;min-width:0;flex:1;' + (isSent ? 'align-items:flex-end' : '');
      renderAudioPlayer(msg, playerCol, isSent);
      var timeDiv = document.createElement('div');
      timeDiv.className = 'chatr-msg-time';
      timeDiv.textContent = formatTime(msg.createdAt || msg.timestamp);
      playerCol.append(timeDiv);
      wrap.append(playerCol);
    } else {
      if (isImageMsg) {
        var uploading = msg._uploading ? 'opacity:.5' : '';
        var imgHtml = '<img class="chatr-img-bubble" src="' + escHtml(msg.content) + '" alt="' + escHtml(msg.fileName || 'image') + '" style="' + uploading + '" />';
        wrap.innerHTML = avatarHtml + '<div style="display:flex;flex-direction:column;' + (isSent ? 'align-items:flex-end' : '') + '">' + imgHtml + '<div class="chatr-msg-time">' + formatTime(msg.createdAt || msg.timestamp) + '</div></div>';
        var imgEl = wrap.querySelector('.chatr-img-bubble');
        if (imgEl) {
          imgEl.onclick = () => lightboxEl.showModal(lightboxEl.innerHTML = '<button style=position:fixed;top:12px;right:12px;width:40px;height:40px;border:0;border-radius:50%;background:var(--cw-bg2);color:var(--cw-text);outline:0;font-size:24px>×</button><img style=max-width:90%;max-height:85% src=' + escHtml(imgEl.src) + '>');
        }
      } else if (isVideoMsg) {
        var uploadingV = msg._uploading ? 'opacity:.5;' : '';
        var colDiv = document.createElement('div');
        colDiv.style.cssText = 'display:flex;flex-direction:column;' + (isSent ? 'align-items:flex-end' : '') + ';max-width:260px';
        var videoEl = document.createElement('video');
        videoEl.className = 'chatr-video-bubble';
        videoEl.src = msg.content + '#t=0.1';
        videoEl.controls = true;
        videoEl.playsInline = true;
        videoEl.preload = 'metadata';
        if (uploadingV) videoEl.style.opacity = '0.5';
        colDiv.append(videoEl);
        if (msg.fileName) {
          var nameDiv = document.createElement('div');
          nameDiv.style.cssText = 'font-size:11px;color:var(--cw-text4);padding:2px 4px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
          nameDiv.innerHTML = ICO_VID + ' ' + escHtml(msg.fileName);
          colDiv.append(nameDiv);
        }
        var timeDiv2 = document.createElement('div');
        timeDiv2.className = 'chatr-msg-time';
        timeDiv2.textContent = formatTime(msg.createdAt || msg.timestamp);
        colDiv.append(timeDiv2);
        wrap.innerHTML = avatarHtml;
        wrap.append(colDiv);
      } else if (isFileMsg) {
        var uploading2 = msg._uploading ? 'opacity:.5' : '';
        var fileHref = resolveAssetUrl(msg.content);
        var fileHtml = '<div class="chatr-file-bubble" style="' + uploading2 + '">' +
          '<span class="chatr-file-icon">' + fileIcon(msg.mimeType) + '</span>' +
          '<div class="chatr-file-info">' +
            '<div class="chatr-file-name">' + escHtml(msg.fileName || 'File') + '</div>' +
            '<div class="chatr-file-size">' + formatFileSize(msg.fileSize) + (msg._uploading ? ' · Uploading…' : '') + '</div>' +
          '</div>' +
          (fileHref && !msg._uploading ? '<a href="' + escHtml(fileHref) + '" download="' + escHtml(msg.fileName || 'file') + '" target="_blank" rel="noopener" style="font-size:14px;text-decoration:none;flex-shrink:0;color:var(--cw-text3)" aria-label="Download">' + ico('attach', 14) + '</a>' : '') +
        '</div>';
        wrap.innerHTML = avatarHtml + '<div style="display:flex;flex-direction:column;' + (isSent ? 'align-items:flex-end' : '') + '">' + fileHtml + '<div class="chatr-msg-time">' + formatTime(msg.createdAt || msg.timestamp) + '</div></div>';
      } else {
        // Text — parse code fences, all inside a single bubble
        var msgCol = document.createElement('div');
        msgCol.style.cssText = 'display:flex;flex-direction:column;min-width:0;max-width:100%;' + (isSent ? 'align-items:flex-end' : '');

        var bubbleDiv = document.createElement('div');
        bubbleDiv.className = 'chatr-msg-bubble';

        var clipDiv = document.createElement('div');
        var segments = parseCodeBlocks(msg.content || '');
        for (var si = 0; si < segments.length; si++) {
          var seg = segments[si];
          if (seg.kind === 'code') {
            clipDiv.append(renderCodeBlockEl(seg.lang, seg.content));
          } else {
            var span = document.createElement('span');
            span.style.whiteSpace = 'pre-wrap';
            span.textContent = seg.content;
            clipDiv.append(span);
          }
        }
        bubbleDiv.append(clipDiv);
        msgCol.append(bubbleDiv);

        var timeDiv2 = document.createElement('div');
        timeDiv2.className = 'chatr-msg-time';
        timeDiv2.textContent = formatTime(msg.createdAt || msg.timestamp);
        msgCol.append(timeDiv2);
        if (avatarHtml) wrap.innerHTML = avatarHtml;
        wrap.append(msgCol);

        // Collapsible "Read more" for long text messages
        (function (clip, bbl) {
          var MAX_H = 200;
          var expanded = false;
          var animating = false;
          setTimeout(function () {
            if (clip.scrollHeight <= MAX_H + 30) return;
            clip.className = 'chatr-text-clip';
            clip.style.maxHeight = MAX_H + 'px';

            var fade = document.createElement('div');
            fade.className = 'chatr-text-fade';
            clip.append(fade);

            var btn = document.createElement('button');
            btn.className = 'chatr-read-more';
            btn.textContent = 'Read more \u25BC';
            bbl.append(btn);

            on(btn,'click', function (e) {
              e.stopPropagation();
              if (animating) return;
              animating = true;
              var willExpand = !expanded;

              if (willExpand) {
                var fullH = clip.scrollHeight;
                clip.style.maxHeight = MAX_H + 'px';
                clip.offsetHeight;
                clip.style.maxHeight = fullH + 'px';
              } else {
                clip.style.maxHeight = clip.scrollHeight + 'px';
                clip.offsetHeight;
                clip.style.maxHeight = MAX_H + 'px';
              }

              var onDone = function () {
                clip.removeEventListener('transitionend', onDone);
                animating = false;
                expanded = willExpand;
                if (willExpand) {
                  clip.style.maxHeight = 'none';
                  fade.style.display = 'none';
                } else {
                  fade.style.display = '';
                }
                btn.textContent = expanded ? 'Show less \u25B2' : 'Read more \u25BC';

                if (willExpand) {
                  var rowRect = wrap.getBoundingClientRect();
                  var bodyRect = elBody.getBoundingClientRect();
                  var overflow = rowRect.bottom - bodyRect.bottom + 20;
                  if (overflow > 0) {
                    elBody.scrollBy({ top: overflow, behavior: 'auto' });
                  }
                }
              };
              on(clip,'transitionend', onDone, { once: true });
              setTimeout(function () { if (animating) onDone(); }, 400);
            });
          }, 0);
        })(clipDiv, bubbleDiv);
      }
    }

    // Remove any existing typing indicator before appending
    var typingEl = document.getElementById('chatr-w-typing');
    if (typingEl) elBody.removeChild(typingEl);

    elBody.append(wrap);

    // Re-add typing indicator after message if it was there
    if (state.agentTyping) showTyping();

    scrollBottom();
  }

  function showTyping() {
    if (document.getElementById('chatr-w-typing')) return;
    var el = document.createElement('div');
    el.id = 'chatr-w-typing';
    el.className = 'chatr-msg recv';

    var avatarHtml = '<div class="chatr-msg-avatar" aria-hidden="true"><img src="' + DEFAULT_PROFILE + '" style="' + AVATAR_IMG_CSS + '" onerror="this.style.display=\'none\'"/></div>';

    el.innerHTML = avatarHtml + '<div class="chatr-typing"><span></span><span></span><span></span></div>';
    elBody.append(el);
    scrollBottom();
  }

  function hideTyping() {
    var el = document.getElementById('chatr-w-typing');
    if (el) elBody.removeChild(el);
  }

  function showSystemMsg(text) {
    var el = document.createElement('div');
    el.className = 'chatr-system-msg';
    el.textContent = text;
    elBody.append(el);
    scrollBottom();
  }

  // ── Start a session: get guest JWT then connect socket ───────────────────────
  function gatherVisitorContext() {
    try {
      var ua = navigator.userAgent || '';
      var visitorKey = null;
      try {
        visitorKey = localStorage.getItem('chatr_visitor_key');
        if (!visitorKey) {
          visitorKey = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'v_' + Date.now() + '_' + Math.random().toString(36).slice(2);
          localStorage.setItem('chatr_visitor_key', visitorKey);
        }
      } catch (e) { /* storage may be blocked */ }
      var browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other';
      var operatingSystem = /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
      var params = new URLSearchParams(location.search);
      var utm = {};
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (key) {
        var value = params.get(key);
        if (value) utm[key] = value.slice(0, 160);
      });
      return {
        pageUrl: location.href,
        pageTitle: document.title,
        referrer: document.referrer || null,
        userAgent: ua,
        browser: browser,
        operatingSystem: operatingSystem,
        screenWidth: screen.width,
        screenHeight: screen.height,
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        visitorKey: visitorKey,
        utm: Object.keys(utm).length ? utm : null,
        detailsEntered: !!state.guestName,
      };
    } catch (e) { return {}; }
  }

  function emitVisitorContext(force) {
    if (!state.socket || !state.socket.connected) return;
    var context = gatherVisitorContext();
    if (!force && context.pageUrl === state.lastContextUrl) return;
    state.lastContextUrl = context.pageUrl || null;
    state.socket.emit('visitor:context', context);
  }

  function flushEngagementEvents() {
    if (!state.token || !state.engagementQueue.length) return;
    var batch = state.engagementQueue.splice(0, 25);
    fetch(API_URL + '/api/widget/engagement-events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + state.token },
      body: JSON.stringify({ events: batch }),
    }).catch(function () { state.engagementQueue = batch.concat(state.engagementQueue).slice(-50); });
  }

  function trackEngagement(type, metadata) {
    if (!state.token) return;
    var context = gatherVisitorContext();
    state.engagementQueue.push({ type: type, pageUrl: context.pageUrl || null, pageTitle: context.pageTitle || null, metadata: metadata || null, occurredAt: new Date().toISOString() });
    if (state.engagementQueue.length >= 10) flushEngagementEvents();
    else if (!state.engagementTimer) state.engagementTimer = setTimeout(function () { state.engagementTimer = null; flushEngagementEvents(); }, 5000);
  }

  function installPageTracking() {
    var lastUrl = location.href;
    var notify = function () {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      emitVisitorContext(true);
      trackEngagement('page_view');
    };
    ['pushState', 'replaceState'].forEach(function (method) {
      var original = history[method];
      if (original.__chatrWrapped) return;
      var wrapped = function () {
        var result = original.apply(this, arguments);
        notify();
        return result;
      };
      wrapped.__chatrWrapped = true;
      history[method] = wrapped;
    });
    on(window,'popstate', notify);
    on(window,'hashchange', notify);
  }

  function startSession(name, firstMessage, contactEmail) {
    var payload = { guestName: name, guestId: state.guestId, context: gatherVisitorContext() };
    if (contactEmail) payload.contactEmail = contactEmail;
    fetch(API_URL + '/api/widget/guest-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (data.error) throw new Error(data.error);

      state.token          = data.token;
      state.guestId        = data.guestId;
      state.guestName      = data.guestName || name;
      state.supportAgentId = data.supportAgentId;
      state.phase          = 'chat';
      trackEngagement('contact_details_submitted');
      trackEngagement('chat_started');

      // Persist session (localStorage in production, not persisted in devMode)
      if (!DEV_MODE) {
        store.set({
          guestId: state.guestId,
          token: state.token,
          guestName: state.guestName,
          phase: 'chat',
          messages: [],
        });
      }

      renderChatPhase();
      loadSocketIO(function () {
        connectSocket(firstMessage);
      });
    })
    .catch(function (err) {
      var startBtn = document.getElementById('chatr-w-start-btn');
      if (startBtn) {
        startBtn.disabled = false;
        startBtn.textContent = 'Start Chat';
      }
      showSystemMsg('Could not connect. Please try again.');
    });
  }

  // Start anonymous presence tracking as soon as the widget loads. This lets
  // support see visitors who have not opened the form or entered details yet.
  function startAnonymousTracking() {
    if (state.visitorTrackingStarted || state.guestId || state.phase === 'chat') return;
    state.visitorTrackingStarted = true;
    fetch(API_URL + '/api/widget/visitor-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: gatherVisitorContext() }),
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data.token || !data.guestId) throw new Error('Visitor session was not created');
        state.token = data.token;
        state.guestId = data.guestId;
        if (!DEV_MODE) store.set({ guestId: state.guestId, token: state.token, guestName: null, phase: 'intro', messages: [] });
        loadSocketIO(function () { connectSocket(null); });
      })
      .catch(function (err) {
        state.visitorTrackingStarted = false;
      });
  }

  // ── Render chat phase layout ─────────────────────────────────────────────────
  function renderChatPhase(isResume) {
    stopVisitorTyping();
    elBody.innerHTML = '';
    elFooter.style.display = 'flex';
    elEndBtn.style.display = 'block';

    if (!isResume) {
      showSystemMsg('Hi ' + firstName(state.guestName) + '! You\'re now connected with ' + firstName(state.supportName) + '. We\'ll be right with you 😊');
    }

    // Show any cached messages
    if (state.messages.length) {
      state.messages.forEach(renderMessage);
      scrollBottomHard();
    } else if (isResume && state.token) {
      fetchHistory();
    }

    // Deduplicate listeners by cloning elements
    var newInput = elInput.cloneNode(true);
    elInput.parentNode.replaceChild(newInput, elInput);
    elInput = newInput;
    var newSend = elSend.cloneNode(true);
    elSend.parentNode.replaceChild(newSend, elSend);
    elSend = newSend;
    var newAttach = elAttach.cloneNode(true);
    elAttach.parentNode.replaceChild(newAttach, elAttach);
    elAttach = newAttach;
    var newFileInput = elFileInput.cloneNode(true);
    elFileInput.parentNode.replaceChild(newFileInput, elFileInput);
    elFileInput = newFileInput;

    on(elInput,'keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        // Count open fences — if odd number, we're inside a code block, allow newline
        var openFences = (elInput.value.match(/^```/gm) || []).length % 2 !== 0;
        if (!openFences) { e.preventDefault(); sendMessage(); }
      }
    });
    on(elInput,'input', function () {
      elInput.style.height = 'auto';
      elInput.style.height = Math.min(elInput.scrollHeight, 100) + 'px';
      elSend.disabled = !elInput.value.trim();
    });
    bindVisitorTyping(elInput);
    queueReceipts();
    on(elSend,'click', sendMessage);
    on(elAttach,'click', function () { elFileInput.click(); });
    on(elFileInput,'change', function () {
      if (elFileInput.files && elFileInput.files[0]) {
        sendFile(elFileInput.files[0]);
        elFileInput.value = '';
      }
    });
    setTimeout(function () { elInput.focus(); }, 100);
  }

  // ── Fetch message history when resuming a session ────────────────────────────
  function resetDeletedSession() {
    if (!state.token) return;
    stopVisitorTyping();
    if (state.socket) { state.socket.disconnect(); state.socket = null; }
    clearInterval(state.contextTimer);
    clearTimeout(state.engagementTimer);
    clearTimeout(state.agentTimer);
    state.contextTimer = state.engagementTimer = null;
    state.engagementQueue = [];
    state.pendingMessage = state.lastContextUrl = null;
    state.socketReady = state.agentTyping = state.visitorTrackingStarted = false;
    state.phase = 'intro';
    state.guestId = state.guestName = state.token = null;
    state.messages = [];
    state.unread = 0;
    store.clear();
    try { localStorage.removeItem('chatr_visitor_key'); } catch (e) {}
    elBody.innerHTML = '';
    elInput.value = elFileInput.value = '';
    elFooter.style.display = elEndBtn.style.display = 'none';
    var dialog = document.getElementById('chatr-w-details-backdrop');
    if (dialog) dialog.remove();
    updateBadge();
    if (state.open) renderIntro();
    startAnonymousTracking();
  }

  // Only an explicit server result can invalidate cached history. A timeout,
  // offline network or an older server must never discard a visitor's chat.
  function checkSession() {
    var token = state.token;
    if (!token) return Promise.resolve(false);
    return fetch(API_URL + '/api/widget/session-state', {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      if (state.token !== token) return false;
      if (data && (data.exists === false ||
          (state.phase === 'chat' && data.hasConversation === false && data.hasMessages === false))) {
        resetDeletedSession();
        return false;
      }
      return true;
    }).catch(function () { return state.token === token; });
  }

  function sendReceipts(messages, status) {
    var token = state.token;
    if (!token || !messages.length) return;
    messages = messages.slice(-100);
    fetch(API_URL + '/api/widget/receipts', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: messages.map(function (m) { return m.id; }), status: status }),
    }).then(function (r) {
      if (!r.ok || token !== state.token) return;
      messages.forEach(function (m) { if (m.status !== 'read') m.status = status; });
      persist();
    }).catch(function () {});
  }

  var receiptTimer;
  function queueReceipts() {
    clearTimeout(receiptTimer);
    receiptTimer = setTimeout(function () {
      var delivered = [], read = [];
      var visible = state.open && !document.hidden && document.hasFocus();
      var bounds = elBody.getBoundingClientRect();
      var inView = new Set();
      if (visible) elBody.querySelectorAll('[data-msg-id]').forEach(function (el) {
        var rect = el.getBoundingClientRect();
        if (rect.bottom > Math.max(0, bounds.top) && rect.top < Math.min(innerHeight, bounds.bottom)) {
          inView.add(el.getAttribute('data-msg-id'));
        }
      });
      state.messages.forEach(function (msg) {
        if (!msg.id || msg.senderId === state.guestId || msg.status === 'read') return;
        if (inView.has(msg.id)) read.push(msg);
        else if (msg.status !== 'delivered') delivered.push(msg);
      });
      sendReceipts(delivered, 'delivered');
      sendReceipts(read, 'read');
    }, 180);
  }

  function stopVisitorTyping() {
    clearTimeout(state._typingTimer);
    state._typingTimer = null;
    clearTimeout(state._draftTimer);
    state._draftTimer = null;
    if (state.typingPulse && state.socket && state.socket.connected) {
      state.socket.emit('widget:typing', { isTyping: false });
    }
    state.typingPulse = 0;
    state.draftText = '';
  }
  function sendVisitorDraft() {
    state._draftTimer = null;
    if (!state.socketReady || !state.socket || !state.socket.connected || !state.draftText) return;
    state.typingPulse = Date.now();
    state.socket.emit('widget:typing', { isTyping: true, text: state.draftText.slice(0, 1000) });
  }
  function emitVisitorTyping(text) {
    state.draftText = text;
    if (!state.socketReady || !state.socket || !state.socket.connected) return;
    var wait = 250 - (Date.now() - state.typingPulse);
    if (!state.typingPulse || wait <= 0) {
      clearTimeout(state._draftTimer);
      sendVisitorDraft();
    } else if (!state._draftTimer) {
      state._draftTimer = setTimeout(sendVisitorDraft, wait);
    }
  }
  function bindVisitorTyping(field) {
    on(field, 'input', function () {
      if (!field.value.trim()) return stopVisitorTyping();
      clearTimeout(state._typingTimer);
      state._typingTimer = setTimeout(stopVisitorTyping, 2000);
      emitVisitorTyping(field.value);
    });
    on(field, 'blur', stopVisitorTyping);
  }
  function agentTyping(active) {
    clearTimeout(state.agentTimer);
    state.agentTyping = active;
    if (!active) return hideTyping();
    if (state.open) showTyping();
    state.agentTimer = setTimeout(function () { agentTyping(false); }, 3500);
  }

  on(elBody, 'scroll', queueReceipts);
  on(window, 'blur', stopVisitorTyping);
  on(window, 'focus', queueReceipts);
  on(document, 'visibilitychange', function () {
    if (document.hidden) stopVisitorTyping();
    else checkSession().then(function (ok) { if (ok) queueReceipts(); });
  });
  setInterval(function () {
    if (state.token) checkSession().then(function (ok) { if (ok) queueReceipts(); });
  }, 30000);

  function fetchHistory() {
    var token = state.token;
    fetch(API_URL + '/api/widget/history', {
      headers: { 'Authorization': 'Bearer ' + state.token },
    })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (token !== state.token || !data || !Array.isArray(data.messages)) return;
      state.messages = data.messages.map(normaliseMsg);
      if (data.messages.length) state.phase = 'chat';
      persist();
      queueReceipts();
      if (state.open && state.phase === 'chat') renderChatPhase(true);

    })
    .catch(function () {});
  }

  // ── Normalise a message from the backend into widget format ─────────────────
  function normaliseMsg(m) {
    var msgType = m.type || 'text';
    var rawContent = m.fileUrl || m.content;
    var isAttachment = Boolean(m.fileUrl) || msgType === 'image' || msgType === 'video' || msgType === 'audio' || msgType === 'file';
    return {
      id:           m.id,
      status:       m.status,
      senderId:     m.senderId,
      content:      isAttachment ? resolveAssetUrl(rawContent) : rawContent,
      type:         msgType,
      fileName:     m.fileName  || null,
      fileSize:     m.fileSize  || null,
      mimeType:     m.fileType  || m.mimeType || null,
      waveformData: m.audioWaveform || m.waveformData || null,
      duration:     m.audioDuration || m.duration     || 0,
      createdAt:    m.createdAt || m.timestamp,
    };
  }

  // ── Send a message ───────────────────────────────────────────────────────────
  function sendMessage() {
    stopVisitorTyping();
    var content = elInput.value.trim();
    if (!content || !state.supportAgentId) return;

    // A restored widget can render before Socket.IO has completed its first
    // handshake. Queue the message so the first click still works.
    if (!state.socket || !state.socket.connected || !state.socketReady) {
      state.pendingMessage = content;
      elInput.value = '';
      elInput.style.height = 'auto';
      elSend.disabled = true;
      elStatusTxt.textContent = 'Sending…';
      return;
    }

    elInput.value = '';
    elInput.style.height = 'auto';
    elSend.disabled = true;
    // Sending from a resolved thread reopens the same conversation.
    elStatusTxt.textContent = 'Online';
    elEndBtn.style.display = 'block';

    state.socket.emit('widget:typing', { isTyping: false });
    state.socket.emit('typing:stop', { recipientId: state.supportAgentId });

    var tempMsg = {
      id: 'temp_' + Date.now(),
      senderId: state.guestId,
      content: content,
      createdAt: new Date().toISOString(),
    };
    state.messages.push(tempMsg);
    renderMessage(tempMsg);
    persist();

    state.socket.emit('message:send', {
      recipientId: state.supportAgentId,
      content: content,
      type: 'text',
    });
    trackEngagement('message_sent');
  }

  // ── Send a file attachment ───────────────────────────────────────────────────
  function sendFile(file) {
    if (!state.token || !state.supportAgentId) return;

    // Show a temporary uploading placeholder
    var tempId = 'temp_file_' + Date.now();
    var isImage = file.type.startsWith('image/');
    var isVideo = file.type.startsWith('video/');
    var tempMsg = {
      id: tempId,
      senderId: state.guestId,
      content: (isImage || isVideo) ? URL.createObjectURL(file) : '',
      type: isImage ? 'image' : isVideo ? 'video' : 'file',
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
      createdAt: new Date().toISOString(),
      _uploading: true,
    };
    renderMessage(tempMsg);
    scrollBottom();

    var formData = new FormData();
    formData.append('file', file);

    fetch(API_URL + '/api/widget/upload', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + state.token },
      body: formData,
    })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r); })
    .then(function (data) {
      // Replace temp placeholder with the real message
      var el = document.querySelector('[data-msg-id="' + tempId + '"]');
      if (el) el.remove();
      if (data.message) {
        // Normalise backend field names → widget field names
        var normMsg = normaliseMsg(data.message);
        state.messages.push(normMsg);
        renderMessage(normMsg);
        persist();
      }
    })
    .catch(function (err) {
      var el = document.querySelector('[data-msg-id="' + tempId + '"]');
      if (el) {
        el.style.opacity = '0.5';
        var timeEl = el.querySelector('.chatr-msg-time');
        if (timeEl) timeEl.textContent = 'Upload failed';
      }
    });
  }

  // ── Load Socket.IO client from CDN ───────────────────────────────────────────
  function loadSocketIO(callback) {
    if (window.io) { callback(); return; }
    var s = document.createElement('script');
    s.src = 'https://cdn.socket.io/4.7.5/socket.io.min.js';
    s.onload = callback;
    s.onerror = function () {
      showSystemMsg('Failed to load chat library. Please refresh the page.');
    };
    document.head.append(s);
  }

  // ── Connect Socket.IO ────────────────────────────────────────────────────────
  function connectSocket(firstMessage) {
    if (state.socket) {
      state.socket.disconnect();
      state.socket = null;
    }

    state.socketReady = false;
    elStatusTxt.textContent = 'Connecting…';

    state.socket = window.io(API_URL, {
      auth: { token: state.token },
      // Prefer polling locally so the self-signed HTTPS certificate and dev
      // server restarts do not surface a misleading one-off websocket error.
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionDelay: 2000,
      reconnectionAttempts: 10,
    });

    state.socket.on('connect', function () {
      elStatusTxt.textContent = 'Online';
      // Don't send firstMessage here — wait for socket:ready which fires after
      // the server has finished its async setup and registered all event handlers.
      // Sending on 'connect' races with the server's connection handler.
    });

    // Server signals it has completed async setup and is ready to receive messages
    state.socket.on('socket:ready', function () {
      state.socketReady = true;
      reportPanel();
      if (state._typingTimer) emitVisitorTyping();
      elStatusTxt.textContent = 'Online';
      emitVisitorContext(true);
      trackEngagement('page_view');
      if (!state.contextTimer) {
        state.contextTimer = setInterval(function () {
          emitVisitorContext(false);
        }, 15000);
      }
      if (firstMessage) {
        var msg = firstMessage;
        firstMessage = null;
        state.socket.emit('message:send', {
          recipientId: state.supportAgentId,
          content: msg,
          type: 'text',
        });
        trackEngagement('message_sent', { firstMessage: true });
        var tempMsg = {
          id: 'temp_first_' + Date.now(),
          senderId: state.guestId,
          content: msg,
          createdAt: new Date().toISOString(),
        };
        state.messages.push(tempMsg);
        renderMessage(tempMsg);
        persist();
      }
      if (state.pendingMessage) {
        var queued = state.pendingMessage;
        state.pendingMessage = null;
        state.socket.emit('message:send', {
          recipientId: state.supportAgentId,
          content: queued,
          type: 'text',
        });
        trackEngagement('message_sent');
        var queuedMsg = {
          id: 'temp_queued_' + Date.now(),
          senderId: state.guestId,
          content: queued,
          createdAt: new Date().toISOString(),
        };
        state.messages.push(queuedMsg);
        renderMessage(queuedMsg);
        persist();
      }
    });

    state.socket.on('widget:details-request', function () {
      showDetailsRequestDialog();
    });

    state.socket.on('widget:session-deleted', function (data) {
      if (data.guestId === state.guestId) resetDeletedSession();
    });
    state.socket.on('widget:typing', function (data) { agentTyping(data.isTyping); });
    state.socket.on('disconnect', function () {
      agentTyping(false);
      stopVisitorTyping();
      state.socketReady = false;
      elStatusTxt.textContent = 'Reconnecting…';
    });

    state.socket.on('connect_error', function (err) {
      var transient = err && (err.message === 'websocket error' || err.message === 'xhr poll error' || err.message === 'transport error');
      if (transient) {
        elStatusTxt.textContent = 'Reconnecting…';
        return;
      }
      if (err.message && err.message.indexOf('Authentication error') !== -1) {
        if (/User not found|invalid token|expired/i.test(err.message)) resetDeletedSession();
        else checkSession();
        return;
      }
      elStatusTxt.textContent = 'Connection error';
    });

    // Incoming message from support agent
    state.socket.on('message:received', function (data) {
      // Accept replies from any support agent working the shared visitor
      // conversation, not only the original assigned agent.
      if (data.senderId !== state.supportAgentId && data.senderIsSupport !== true) return;

      if (data.senderIsSupport === true && data.senderId !== state.supportAgentId) {
        state.supportAgentId = data.senderId;
        state.supportName = data.senderDisplayName || state.supportName;
        state.supportAvatar = data.senderProfileImage || state.supportAvatar;
        elName.textContent = firstName(state.supportName);
        if (state.supportAvatar) setAvatarContent(state.supportAvatar, state.supportName);
      }

      hideTyping();
      state.agentTyping = false;
      // An agent reply reopens a thread that the visitor previously ended.
      elStatusTxt.textContent = 'Online';
      elEndBtn.style.display = 'block';

      var msg = normaliseMsg({
        id:            data.id || data.messageId,
        senderId:      data.senderId,
        content:       data.content,
        fileUrl:       data.fileUrl,
        type:          data.type,
        fileName:      data.fileName,
        fileSize:      data.fileSize,
          fileType:      data.fileType || data.mimeType,
        audioWaveform: data.audioWaveform || data.waveform,
        audioDuration: data.audioDuration || data.duration,
        createdAt:     data.timestamp || data.createdAt || new Date().toISOString(),
      });

      // A support agent can contact an anonymous visitor before the visitor
      // completes the intro form. Switch to the chat view before appending the
      // message; otherwise it appears underneath the form.
      if (state.phase === 'intro') {
        state.phase = 'chat';
        renderChatPhase(true);
      }
      state.messages.push(msg);
      renderMessage(msg);
      persist();

      if (!state.open) {
        state.unread++;
        updateBadge();
        // Agent-initiated contact should surface immediately, even when the
        // visitor has not opened the widget yet.
        openPanel();
      }

      queueReceipts();
    });

    // Message confirmed sent (server echo)
    state.socket.on('message:sent', function (data) {
      // Replace temp message with confirmed one
      var tempEl = elBody.querySelector('[data-msg-id^="temp_"]');
      if (tempEl && data.id) {
        var oldId = tempEl.getAttribute('data-msg-id');
        var pending = state.messages.find(function (m) { return m.id === oldId; });
        if (pending) { pending.id = data.id; persist(); }
        tempEl.setAttribute('data-msg-id', data.id);
      }
    });

    // Message edited by support agent — silently update content, no "edited" indicator
    state.socket.on('message:edited', function (data) {
      if (!data.messageId || data.content === undefined) return;
      var foundMsg = null;
      for (var i = 0; i < state.messages.length; i++) {
        if (state.messages[i].id === data.messageId) {
          state.messages[i].content = data.content;
          foundMsg = state.messages[i];
          break;
        }
      }
      // Re-render the text content in the DOM (handles code blocks correctly)
      var el = elBody.querySelector('[data-msg-id="' + data.messageId + '"]');
      if (el) {
        // Find the column div that holds bubbles + time (skip the avatar)
        var cols = el.querySelectorAll('div');
        var msgCol = null;
        for (var c = 0; c < cols.length; c++) {
          if (cols[c].querySelector('.chatr-msg-bubble') || cols[c].querySelector('.chatr-code-block')) {
            msgCol = cols[c]; break;
          }
        }
        if (msgCol) {
          // Preserve the time element
          var timeEl = msgCol.querySelector('.chatr-msg-time');
          var timeHtml = timeEl ? timeEl.outerHTML : '';
          // Rebuild content
          msgCol.innerHTML = '';
          var segments = parseCodeBlocks(data.content || '');
          for (var si = 0; si < segments.length; si++) {
            var seg = segments[si];
            if (seg.kind === 'code') {
              msgCol.append(renderCodeBlockEl(seg.lang, seg.content));
            } else {
              var bubble = document.createElement('div');
              bubble.className = 'chatr-msg-bubble';
              bubble.textContent = seg.content;
              msgCol.append(bubble);
            }
          }
          if (timeHtml) {
            var tmp = document.createElement('div');
            tmp.innerHTML = timeHtml;
            if (tmp.firstChild) msgCol.append(tmp.firstChild);
          }
        }
      }
      persist();
    });

    // Message unsent by support agent — silently remove, no placeholder
    state.socket.on('message:unsent', function (data) {
      if (!data.messageId) return;
      state.messages = state.messages.filter(function (m) { return m.id !== data.messageId; });
      var el = elBody.querySelector('[data-msg-id="' + data.messageId + '"]');
      if (el) el.remove();
      persist();
    });

    // Typing indicator from support agent — server emits typing:status with { userId, isTyping }
    state.socket.on('typing:status', function (data) {
      if (data.userId === state.supportAgentId) agentTyping(data.isTyping);
    });

    // Legacy event names — kept for compatibility
    state.socket.on('typing:start', function (data) {
      if (data.userId === state.supportAgentId) agentTyping(true);
    });

    state.socket.on('typing:stop', function (data) {
      if (data.userId === state.supportAgentId) agentTyping(false);
    });

    // Presence updates
    state.socket.on('user:status', function (data) {
      if (data.userId !== state.supportAgentId) return;
      elStatusTxt.textContent = data.status === 'online' ? 'Online' : firstName(state.supportName) + ' will reply soon';
      var dot = document.querySelector('.chatr-status-dot');
      if (dot) dot.style.background = data.status === 'online' ? '#4ade80' : '#94a3b8';
    });
  }

  installPageTracking();

  // ── End chat (guest explicitly leaves) ──────────────────────────────────────
  function endChat() {
    // Notify backend so support agent sees the "left" message
    if (state.token) {
      fetch(API_URL + '/api/widget/end-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + state.token,
        },
      }).catch(function () { /* best-effort */ });
    }

    // Keep the socket alive so the visitor can reply immediately and support
    // can still reach the same persistent thread after it is resolved.
    if (state.socket) {
      try { state.socket.emit('typing:stop', { recipientId: state.supportAgentId }); } catch (e) { /* ignore */ }
    }

    // Keep the token, visitor ID and message history. Ending a chat resolves
    // the thread; a later reply or agent message reopens this same thread.
    if (state.contextTimer) { clearInterval(state.contextTimer); state.contextTimer = null; }
    persist();
    elEndBtn.style.display = 'none';
    elStatusTxt.textContent = 'Chat closed — reply to reopen';
    showSystemMsg('This conversation is closed. Reply here any time to reopen it.');
  }

  // ── Toggle panel open/closed ─────────────────────────────────────────────────
  function reportPanel() {
    if (state.socketReady && state.socket && state.socket.connected) {
      state.socket.emit('widget:panel', state.open);
    }
  }

  function openPanel() {
    state.open = true;
    reportPanel();
    state.unread = 0;
    updateBadge();
    panel.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    setLauncherState(true);
    persist(true);
    trackEngagement('widget_open');

    if (state.phase === 'intro') {
      fetchSupportAgent(function () {
        renderIntro();
      });
    } else if (state.phase === 'chat') {
      // Render the chat UI (footer, input, history)
      // isResume=true suppresses the welcome banner and loads history
      renderChatPhase(true);
      // Connect socket only if not already connected from auto-init
      if (!state.socket || !state.socket.connected) {
        loadSocketIO(function () {
          connectSocket(null);
        });
      }
    }
  }

  function closePanel() {
    stopVisitorTyping();
    state.open = false;
    reportPanel();
    panel.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    setLauncherState(false);
    persist(true);
    if (state.socket) {
      state.socket.emit('widget:typing', { isTyping: false });
    state.socket.emit('typing:stop', { recipientId: state.supportAgentId });
    }
  }

  // ── Fetch support agent info ─────────────────────────────────────────────────
  function fetchSupportAgent(cb) {
    fetch(API_URL + '/api/widget/support-agent')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.id) {
          state.supportAgentId = data.id;
          state.supportName    = data.displayName || data.username || 'Support';
          state.supportAvatar  = data.profileImage || null;
          state.supportOnline  = !!data.online;
          elName.textContent   = firstName(state.supportName);
          if (state.supportAvatar) {
            setAvatarContent(state.supportAvatar, state.supportName);
          } else {
            var defaultImg = document.createElement('img');
            defaultImg.src = DEFAULT_PROFILE;
            defaultImg.style.cssText = AVATAR_IMG_CSS;
            defaultImg.onerror = function () { elAvatar.textContent = '?'; };
            elAvatar.innerHTML = '';
            elAvatar.append(defaultImg);
          }
          elStatusTxt.textContent = data.online ? 'Online' : 'Away';
          var dot = document.querySelector('.chatr-status-dot');
          if (dot) dot.style.background = data.online ? '#4ade80' : '#94a3b8';
        } else {
          state.supportOnline = false;
          elStatusTxt.textContent = 'Away';
        }
        if (cb) cb();
      })
      .catch(function () {
        state.supportOnline = false;
        elStatusTxt.textContent = 'Away';
        if (cb) cb();
      });
  }

  // ── Event listeners ──────────────────────────────────────────────────────────
  on(btn,'click', function () {
    if (state.open) closePanel(); else openPanel();
  });

  on(elClose,'click', closePanel);

  on(elEndBtn,'click', function () {
    if (confirm('Are you sure you want to end this chat?')) {
      endChat();
    }
  });


  // Close on Escape key
  on(document,'keydown', function (e) {
    if (e.key === 'Escape' && state.open && !lightboxEl.open) closePanel();
  });

  // Validate restored history before displaying it or reconnecting.
  fetchSupportAgent(function () {
    if (!state.guestId || !state.token) return startAnonymousTracking();
    checkSession().then(function (valid) {
      if (!valid) return;
      loadSocketIO(function () {
        connectSocket(null);
        if (state.open) {
          panel.classList.add('open');
          btn.setAttribute('aria-expanded', 'true');
          setLauncherState(true);
          if (state.phase === 'chat') renderChatPhase(true);
          else renderIntro();
        }
        if (state.phase === 'chat' || state.messages.length) fetchHistory();
      });
    });
  });

})();

