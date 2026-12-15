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

1. Connect to the VPS over SSH. Identify the affected service in the table above. The marketing website uses a separate repository from the chat application.
2. Back up the current release. Sync the changed files, preserving environment files, `backend/uploads` and installed dependencies.
3. For application updates, install changed dependencies, regenerate the Prisma client if the schema changed and apply pending migrations after backing up PostgreSQL. Rebuild the widget if its source changed.
4. Build the affected service in its project directory. After a successful build, restart that service with systemd and check its status. For example, a website update uses `sudo systemctl restart chatr-website.service` followed by `systemctl is-active chatr-website.service`.
5. Verify the affected public pages. For backend updates, check `/api/health` and test a live conversation. For documentation changes, open the edited pages in the website’s docs viewer.

The website reads Markdown from the app’s `Documentation/` directory at request time. Markdown-only updates take effect without rebuilding or restarting the website.

## Environment

The backend uses local `DATABASE_URL` and Redis settings (`127.0.0.1`). Email, SMS, OpenAI and domain settings remain provider-specific environment variables; no cloud storage credentials are required.
