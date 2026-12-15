# VPS Deployment

Chatr runs on a single VPS with local PostgreSQL, Redis, Nginx and systemd.

## Services

| Service | Port | Process |
|---|---:|---|
| Marketing website | 3002 | `chatr-website.service` |
| Chat frontend | 3000 | `chatr-frontend.service` |
| Backend API/WebSocket | 3101 | `chatr-backend.service` |
| PostgreSQL | 5432 | local database |
| Redis | 6379 | local cache/presence |

The public domains are configured in Nginx and should point to the VPS. Only HTTP/HTTPS and the SSH port need to be exposed publicly; WebSockets use the API HTTPS endpoint and do not require a separate firewall port.

## Runtime storage

Uploaded files and generated image variants are stored on the VPS under `backend/uploads`. Keep this directory when syncing application code and include it in backups.

## Deployment checklist

1. Sync the source while preserving `.env`, `backend/uploads`, and installed dependencies.
2. Run `npm ci`, Prisma client generation and database migrations on the VPS.
3. Build the widget, backend, frontend and marketing website.
4. Restart the three systemd services.
5. Check `/api/health`, the widget demo and a live visitor conversation.

## Environment

The backend uses local `DATABASE_URL` and Redis settings (`127.0.0.1`). Email, SMS, OpenAI and domain settings remain provider-specific environment variables; no cloud storage credentials are required.
