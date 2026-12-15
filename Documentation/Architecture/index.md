# System Architecture

## Overview

Chatr is a three-tier real-time messaging platform: a Next.js 16 client, an Express 4 API server, and a PostgreSQL 16 database. Real-time communication runs over Socket.io on the same Express process. File uploads are stored locally (`/uploads`) in development and on local VPS storage in production. Presence, session state, conversation caching, and rate limiting are managed in Redis.

## High-Level Architecture

```mermaid
graph TB
    subgraph CLIENT
        direction LR
        CT["Next.js 16 · React 19 · TypeScript"]
        Pages["Pages<br/>/app/*"]
        Contexts["Contexts<br/>WS · Theme · Toast · Panel · Presence"]
        Components["Components<br/>UI Layer"]
        IDB["IndexedDB<br/>Offline Queue + Message Cache"]
    end

    subgraph SERVER
        direction LR
        ST["Express.js · Node.js 20 · TypeScript"]
        REST["REST<br/>/api/*"]
        WS["Socket.io<br/>Handlers"]
        JWT["JWT<br/>Auth"]
        Multer["Multer<br/>Uploads"]
    end

    subgraph DATA["DATA LAYER — VPS"]
        direction LR
        PG["PostgreSQL<br/>Users · Messages · Conversations · Friendships"]
        Redis["Redis<br/>Presence · Conversations Cache · Rate Limiting"]
        Files["VPS filesystem<br/>Files · Audio · Images"]
    end

    CLIENT -->|"HTTP REST + WebSocket"| SERVER
    SERVER -->|"Prisma ORM"| PG
    SERVER -->|"ioredis"| Redis
    SERVER -->|"local filesystem"| Files
```

## Technology Stack

### Frontend

| Layer | Technology | Version |
|-------|-----------|---------|
| Framework | Next.js | 16.x |
| UI Library | React | 19.x |
| Language | TypeScript | 5.x |
| Styling | CSS Modules + CSS custom properties | — |
| Real-time | Socket.io Client | 4.x |
| State Management | React Context API | — |
| Offline Storage | Dexie (IndexedDB wrapper) | 4.x |
| Animation | Framer Motion | 12.x |
| HTTP Client | Fetch API (native) | — |

### Backend

| Layer | Technology | Version |
|-------|-----------|---------|
| Runtime | Node.js | 20.x |
| Framework | Express.js | 4.x |
| Language | TypeScript | 5.x |
| Real-time | Socket.io | 4.x |
| ORM | Prisma | 5.x |
| Database | PostgreSQL | 16.x |
| Cache / Presence | Redis (ioredis) | 7.x |
| Auth | JWT (jsonwebtoken, HS256) | 9.x |
| File Upload | Multer | 1.x |
| Password Hashing | bcryptjs (10 rounds) | — |
| 2FA | speakeasy (TOTP) | — |
| SMS | SMS Works | — |
| Email | Mailtrap (Nodemailer) | — |
| API Docs | Swagger UI + swagger-jsdoc | — |

### Infrastructure (Production)

| Service | Technology | Configuration |
|---------|------------|------|
| App Server | VPS | Ubuntu 24.04 |
| Database | PostgreSQL | pg16, local |
| Cache | Redis | local |
| File Storage | VPS filesystem | `backend/uploads` |
| Reverse Proxy | Nginx | on VPS |
| Process Manager | systemd | Separate website, frontend and backend services |
| SSL | Let's Encrypt (Certbot) | — |

## Request Lifecycle

### REST Request

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Nginx
    participant E as Express
    participant J as JWT Middleware
    participant R as Route Handler
    participant P as Prisma
    participant DB as PostgreSQL

    B->>N: HTTPS request
    N->>E: proxy_pass :3101
    E->>J: authenticateToken middleware
    J-->>E: "req.user = { userId, username }"
    E->>R: route handler
    R->>P: prisma.model.operation()
    P->>DB: SQL query
    DB-->>P: result rows
    P-->>R: typed objects
    R-->>B: JSON response
```

### WebSocket Connection & Messaging

```mermaid
sequenceDiagram
    participant S as Sender
    participant SV as Socket.io Server
    participant RD as Redis
    participant R as Recipient
    participant DB as PostgreSQL

    S->>SV: "connect (auth: { token })"
    SV->>SV: verify JWT → socket.userId
    SV->>SV: "socket.join(user:userId room)"
    SV->>RD: store presence online
    SV->>SV: getConnectedUserIds
    SV-->>S: presence:update (online user list)
    SV-->>R: user:status (online) — connected users only

    S->>SV: "message:send { recipientId, content, type }"
    SV->>DB: getOrCreateConversation + prisma.message.create
    SV-->>R: "message:received { id, content, status: delivered }"
    SV-->>S: "message:sent { id, status }"

    R->>SV: message:read "messageId"
    SV->>DB: update status = "read"
    SV-->>S: "message:status { status: read }"
```

### File Upload Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant API as Express REST
    participant DB as PostgreSQL
    participant SV as Socket.io
    participant R as Recipient

    C->>API: POST /api/messages/upload (multipart)
    API->>API: Multer saves file to backend/uploads
    API->>DB: prisma.message.create (fileUrl, type)
    API-->>C: "{ messageId, fileUrl, needsWaveformGeneration }"
    C->>SV: "message:send { messageId, recipientId }"
    SV-->>R: message:received (with fileUrl)
    Note over C: Audio/Voice only
    C->>C: OfflineAudioContext decode
    C->>API: PATCH /api/messages/:id/waveform
    API->>DB: update audioWaveform, audioDuration
    API->>SV: emit audio:waveform to both users
```

## Directory Structure

```
chatr/
├── frontend/
│   ├── src/
│   │   ├── app/                  # Pages + layouts (Next.js App Router)
│   │   │   ├── app/              # Authenticated routes: chat, friends, settings, groups
│   │   │   ├── demo/             # Component demos
│   │   │   ├── docs/             # Documentation viewer
│   │   │   ├── dashboard/        # Admin dashboard
│   │   │   └── email-preview/    # Email template preview
│   │   ├── components/
│   │   │   ├── messaging/        # ConversationsList, ChatView, MessageInput, MessageBubble, EmojiPicker
│   │   │   ├── CallOverlay/      # Full-screen voice call UI
│   │   │   ├── form-controls/    # Button, Input, Select, Checkbox, Radio, DatePicker, RangeSlider
│   │   │   ├── forms/            # LoginForm, LoginVerification, EmailVerification, ForgotPassword
│   │   │   ├── panels/           # PanelContainer, AuthPanel, DemoPanels
│   │   │   ├── layout/           # AppLayout, MobileLayout, BottomNav, BackgroundBlobs
│   │   │   ├── image-manip/      # ProfileImage/CoverImage Uploader + Cropper
│   │   │   ├── dialogs/          # BottomSheet, ConfirmationDialog, Lightbox
│   │   │   └── utility/          # Logo, ThemeToggle, ToastContainer, PresenceAvatar
│   │   ├── contexts/             # WebSocket, Call, Theme, Toast, Panel, Presence, UserSettings
│   │   ├── hooks/                # useAuth, useConversationList, useFriends, useMessageInput
│   │   ├── lib/                  # api, auth, db, offline, imageServices, messageCache
│   │   ├── types/                # User, Message, Conversation, Group
│   │   └── utils/                # extractWaveform, audio helpers
│   └── public/                   # Static assets
│
├── backend/
│   └── src/
│       ├── index.ts              # Express + Socket.io entry point
│       ├── middleware/            # auth.ts (JWT verification)
│       ├── routes/               # auth, users, messages, friends, conversations, groups,
│       │                         # file-upload, email-templates, dashboard, contact
│       ├── socket/               # handlers.ts (messaging, presence, call signaling)
│       ├── lib/                  # redis, conversation helpers, prisma, imageResize
│       └── services/             # email (Mailtrap), sms (SMS Works), waveform
│
├── prisma/
│   ├── schema.prisma             # Database schema
│   └── migrations/               # Migration history
│
├── widget-src/                   # Widget source + build script (not served)
├── widget/                       # Minified widget output (chatr.js + icons)
├── certs/                        # mkcert TLS certificates (dev only)
└── Documentation/                # Technical docs (this site)
```

## Context Provider Tree

```mermaid
graph TD
    RootLayout --> ThemeProvider
    ThemeProvider --> ToastProvider
    ToastProvider --> ConfirmationProvider
    ConfirmationProvider --> PanelProvider
    PanelProvider --> WebSocketProvider
    WebSocketProvider --> PresenceProvider
    PresenceProvider --> UserSettingsProvider
    UserSettingsProvider --> LogProvider
    LogProvider --> PageContent["Page Content"]
```

## Authentication & Session Flow

```mermaid
flowchart TD
    A[User visits /app/*] --> B{localStorage has token + user?}
    B -- No --> C[Redirect to /]
    B -- Yes --> D[AppLayout mounts]
    D --> E[WebSocketProvider connects to Socket.io]
    E --> F{JWT valid?}
    F -- No --> G[connect_error → user redirected]
    F -- Yes --> H[socket.userId assigned]
    H --> I["socket joins user:userId room"]
    I --> J[Store presence in Redis]
    J --> K["Broadcast user:status to connected users only"]
    K --> L[presence:update sent to client]
```

---

## See Also

- [VPS deployment](../Getting-Started/DEPLOYMENT.md) — services, ports, storage and deployment checks
