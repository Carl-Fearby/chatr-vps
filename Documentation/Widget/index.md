# Chatr Embeddable Widget

A drop-in chat widget that connects website visitors to a Chatr support agent via WebSocket.

## Overview

The widget is a self-contained vanilla JavaScript IIFE (~37 kB minified, ~12 kB gzipped) that injects a floating chat button and panel into any webpage. It supports:

- Real-time text, file, image, video, and audio messaging
- Code block syntax highlighting with copy-to-clipboard
- Collapsible long messages ("Read more")
- Dark/light/auto theme support
- Session persistence (72h TTL) via localStorage
- Audio waveform visualization (Canvas API)
- Inline SVG data URIs for core UI icons (chat, send, attach, play, pause) with external SVG fallback for file-type icons
- Visitor context capture (page URL, referrer, user agent, screen size, language, timezone) sent on session start
- Offline message form — when the support agent is offline, the intro panel is replaced by a contact form (name, email, message) that posts to `POST /api/widget/offline-message`
- Agent online/offline status — `GET /api/widget/support-agent` now returns an `online` boolean derived from Redis presence

## Directory Structure

```
widget-src/                     # Source (not publicly served)
├── chatr.js                    # Full widget source (~75 kB)
├── build.js                    # Build script (Terser + string shortening)
├── jest.config.js              # Widget test config
└── __tests__/
    └── widget.test.js          # 54 unit + build pipeline tests

widget/                         # Output (served at /widget/)
├── chatr.js                    # Minified widget (~37 kB, ~12 kB gz)
└── icons/                      # SVG icons (file-type only; UI icons are inlined)
    ├── file.svg                # Generic file type
    ├── img.svg                 # Image file type
    ├── audio.svg               # Audio file type
    ├── video.svg               # Video file type
    ├── pdf.svg                 # PDF file type
    ├── doc.svg                 # Word document type
    ├── xls.svg                 # Spreadsheet type
    └── zip.svg                 # Archive type
```

## Embedding

### Simplest — data attributes on the script tag

```html
<script
  src="https://api.chatr-app.online/widget/chatr.js"
  data-accent-color="#00beff"
  data-title="Support Chat"
  data-greeting="Hi there! How can we help?"
></script>
```

### Alternative — config object

```html
<script>
  window.ChatrWidgetConfig = {
    apiUrl: 'https://api.chatr-app.online',
    accentColor: '#00beff',
    accentColor2: '#007fff',
    title: 'Support Chat',
    greeting: 'Hi there! How can we help you today?',
    theme: 'auto',
    devMode: false,
  };
</script>
<script src="https://api.chatr-app.online/widget/chatr.js"></script>
```

### Config options

| Option | Data attribute | Default | Description |
|--------|---------------|---------|-------------|
| `apiUrl` | — | Auto-detected from script src | Backend API base URL |
| `accentColor` | `data-accent-color` | `#00beff` | Primary brand colour |
| `accentColor2` | `data-accent-color-2` | Auto-derived | Secondary gradient colour |
| `title` | `data-title` | `Support Chat` | Chat panel header title |
| `greeting` | `data-greeting` | `Hi there...` | Welcome message text |
| `theme` | `data-theme` | `auto` | `dark`, `light`, or `auto` |
| `devMode` | — | `false` | Clears session on every load (for testing) |

**Priority:** `ChatrWidgetConfig` > `data-*` attribute > built-in default

## Build Pipeline

### Commands

```bash
npm run widget:build    # One-off build
npm run widget:watch    # Watch mode (also started by dev.sh)
```

### Build process

1. **Source** (`widget-src/chatr.js`) is read
2. **DOM aliases** injected — `document.createElement` → `_$ce`, etc.
3. **Terser** minifies with 3 compression passes, toplevel mangling
4. **String shortening** — internal CSS class names, custom properties, and data attributes are replaced with short tokens via `REPLACE_MAP`
5. **Banner** prepended with version and copyright
6. **Output** written to `widget/chatr.js`

### What gets shortened

| Category | Example | Shortened |
|----------|---------|-----------|
| CSS classes | `chatr-msg-bubble` | `_Mb` |
| CSS IDs | `chatr-w-send` | `_Se` |
| Custom properties | `--cw-shadow` | `--m` |
| Data attributes | `data-msg-id` | `data-mi` |

**Preserved** (externally referenced): `chatr-widget-btn`, `chatr-widget-panel`, `chatr-app`, all `data-accent-*` and `data-theme` attributes, all `ChatrWidgetConfig` property names.

## Icon System

### UI Icons (inline data URIs)

Core UI icons (chat, send, attach, play, pause) are embedded as `data:image/svg+xml` URIs directly in CSS `mask-image` declarations. This avoids external network requests and prevents rendering failures on HTTPS pages with self-signed certificates (e.g. Safari refusing to load cross-origin SVGs via `mask-image` over untrusted HTTPS).

```css
.chatr-ico {
  display: inline-block;
  background: currentColor;
  mask-image: url('data:image/svg+xml,...');
  mask-size: contain;
}
```

Single quotes within SVG attributes are URL-encoded as `%27` to prevent CSS `url()` parsing breakage.

### File Type Icons (external SVGs)

File type icons (file, img, audio, video, pdf, doc, xls, zip) are coloured SVGs with baked-in MIME type labels, loaded as `<img>` elements from `/widget/icons/`.

The widget has **no dependency on Font Awesome** — all icons are either inline SVG data URIs or external SVG files.

## Widget API Routes

All widget API routes are defined in `backend/src/routes/widget.ts`.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/widget/guest-session` | No | Create/resume a guest session |
| GET | `/api/widget/history` | JWT | Fetch chat history |
| POST | `/api/widget/upload` | JWT | Upload file attachment (50MB limit) |
| POST | `/api/widget/end-chat` | JWT | End the chat session |
| GET | `/api/widget/support-agent` | No | Get support agent info |

File uploads use the same MIME type whitelist as the main app (images, audio, video, documents, archives).

## Contact Email

The `POST /api/widget/guest-session` endpoint accepts an optional `contactEmail` field. When provided, the email is stored on the guest user record and displayed in the admin panel alongside the guest's display name. This allows support agents to follow up with visitors outside the chat.

## Admin Panel

Support users can review all widget contacts from the **Widget Contacts** admin page (`/app/admin`). The admin panel displays a list of all guest users, their contact emails, message counts, and conversation history. Contacts can be deleted (with cascade deletion of messages and conversations). See the [Admin documentation](../Admin/index.md) for full details.

## Session Lifecycle

```
[Visitor loads page]
     │
     ▼
[Check localStorage for existing session]
     │
     ├── Found + valid → Resume chat (reconnect WebSocket)
     │
     └── Not found → Show intro form (name + first message)
                          │
                          ▼
                    POST /api/widget/guest-session
                          │
                          ▼
                    Connect Socket.io with JWT
                          │
                          ▼
                    [Chat active — messages via WebSocket]
                          │
                          ▼
                    [End Chat] → POST /api/widget/end-chat
                          │
                          ▼
                    Clear localStorage → Show intro form
```

A guest token expires 72 hours after it is issued. The widget saves that deadline with the chat in localStorage so visitors can return on the same site and browser. Opening or closing the panel and sending messages keep the same deadline. Expiry clears the saved session on the next load. Conversations are retained for support. In `devMode`, sessions use `sessionStorage` instead and are cleared on every widget load.

## Testing

54 tests in `widget-src/__tests__/widget.test.js`:

- **Source sync checks** — verify test implementations match widget source signatures
- **Pure function tests** — `escHtml`, `firstName`, `formatFileSize`, `formatTime`, `fmtSecs`, `hexToHsl`, `hslToHex`, `deriveAccent2`, `tokeniseCode`, `parseCodeBlocks`, `normaliseMsg`
- **Build pipeline tests** — output size, Font Awesome removal, class name shortening, gzip budget, SVG icons

```bash
npm run test:widget
```

## Demo Page

The Next.js app includes a widget demo at `/widget-demo` (`frontend/src/app/widget-demo/page.tsx`). The embed snippet dynamically uses the current API URL so it works in both local development and production.
