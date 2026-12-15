#!/bin/bash

echo "🚀 Starting Chatr development servers..."
echo ""

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

# Kill existing processes
pkill -9 -f "npm run dev" 2>/dev/null
pkill -9 -f "next dev" 2>/dev/null
pkill -9 -f "tsx watch" 2>/dev/null
pkill -9 -f "prisma studio" 2>/dev/null
pkill -9 -f "storybook dev" 2>/dev/null
pkill -9 -f "widget-src/build.js" 2>/dev/null
lsof -ti:3000 | xargs kill -9 2>/dev/null
lsof -ti:3001 | xargs kill -9 2>/dev/null
lsof -ti:3002 | xargs kill -9 2>/dev/null
lsof -ti:5555 | xargs kill -9 2>/dev/null
lsof -ti:6006 | xargs kill -9 2>/dev/null
sleep 1

# Use native PostgreSQL and Redis. Docker is optional and no longer required
# for the normal development workflow.
echo "🐘 Checking local PostgreSQL..."
if ! command -v psql >/dev/null 2>&1 || ! command -v pg_isready >/dev/null 2>&1; then
    echo "❌ PostgreSQL client tools are required. Install PostgreSQL 16, then rerun dev.sh."
    exit 1
fi
if ! pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
    if command -v brew >/dev/null 2>&1; then
        brew services start postgresql@16 >/dev/null 2>&1 || brew services start postgresql >/dev/null 2>&1 || true
    elif command -v systemctl >/dev/null 2>&1; then
        sudo systemctl start postgresql || true
    fi
fi
if ! pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
    echo "❌ PostgreSQL is not accepting connections on 127.0.0.1:5432."
    exit 1
fi

echo "🔴 Checking local Redis..."
if ! command -v redis-cli >/dev/null 2>&1; then
    echo "❌ redis-cli is required. Install Redis, then rerun dev.sh."
    exit 1
fi
if ! redis-cli ping >/dev/null 2>&1; then
    if command -v brew >/dev/null 2>&1; then
        brew services start redis >/dev/null 2>&1 || true
    elif command -v systemctl >/dev/null 2>&1; then
        sudo systemctl start redis-server || true
    else
        redis-server --daemonize yes
    fi
fi
if ! redis-cli ping >/dev/null 2>&1; then
    echo "❌ Redis is not accepting connections on 127.0.0.1:6379."
    exit 1
fi

# Create the development role/database when the local PostgreSQL user can do so.
if psql -h 127.0.0.1 -d postgres -Atqc "select 1" >/dev/null 2>&1; then
    psql -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='chatr_user') THEN CREATE ROLE chatr_user LOGIN PASSWORD 'chatr_password'; ELSE ALTER ROLE chatr_user WITH LOGIN PASSWORD 'chatr_password'; END IF; END \$\$;" >/dev/null
    if [ -z "$(psql -h 127.0.0.1 -d postgres -Atqc "select 1 from pg_database where datname='chatr'")" ]; then
        createdb -h 127.0.0.1 -O chatr_user chatr
    fi
else
    echo "⚠️  PostgreSQL is running, but the current user cannot create the Chatr role/database."
    echo "   Create chatr_user/chatr manually, then rerun dev.sh."
    exit 1
fi
echo "✓ PostgreSQL and Redis are ready"
echo ""

# Apply any pending database migrations and regenerate client
(cd "$SCRIPT_DIR/backend" && npx prisma migrate deploy --skip-generate 2>/dev/null && npx prisma generate 2>/dev/null) || true

# Start servers. Set the ports explicitly: the frontend proxy expects the
# backend on 3001, and an inherited PORT value must not move either server.
(cd "$SCRIPT_DIR/backend" && PORT=3001 npm run dev) &
BACKEND_PID=$!

(cd "$SCRIPT_DIR/frontend" && PORT=3000 npm run dev) &
FRONTEND_PID=$!

(cd "$SCRIPT_DIR/backend" && BROWSER=none npx prisma studio --browser none) &
PRISMA_PID=$!

(cd "$SCRIPT_DIR/frontend" && npx storybook dev -p 6006 --no-open > /tmp/storybook.log 2>&1 &)
STORYBOOK_PID=$!

(cd "$SCRIPT_DIR" && npm run widget:watch > /tmp/widget-watch.log 2>&1) &
WIDGET_PID=$!

# Dashboard cache invalidator — watches source dirs and pings the backend
# to clear cached metrics whenever files change
(
  sleep 5  # wait for backend to start
  if command -v fswatch &>/dev/null; then
    fswatch -r -l 2 --event Created --event Updated --event Removed \
      "$SCRIPT_DIR/frontend/src" "$SCRIPT_DIR/backend/src" "$SCRIPT_DIR/widget-src" 2>/dev/null | \
    while read -r _; do
      curl -s -X POST http://localhost:3001/api/dashboard/invalidate > /dev/null 2>&1
    done
  else
    while true; do
      sleep 30
      curl -s -X POST http://localhost:3001/api/dashboard/invalidate > /dev/null 2>&1
    done
  fi
) > /tmp/dashboard-watch.log 2>&1 &
DASHBOARD_PID=$!

LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || echo "unknown")

echo ""
echo "✓ Servers started (HTTPS)"
echo "  Frontend:  https://localhost:3000"
echo "  Backend:   http://localhost:3001  (internal proxy)"
echo "             https://localhost:3002  (browser HTTPS)"
echo "  API Docs:  http://localhost:3001/api/docs"
echo "  Database:  http://localhost:5555"
echo "  Storybook: http://localhost:6006 (logs: /tmp/storybook.log)"
echo "  Widget:    watching widget-src/chatr.js (logs: /tmp/widget-watch.log)"
echo "  Dashboard: live metrics at https://localhost:3000/dashboard"
echo ""
echo "  📱 LAN:    https://${LAN_IP}:3000"
echo "  📱 LAN:    https://$(scutil --get LocalHostName 2>/dev/null || echo '?').local:3000"
echo ""
echo "Press Ctrl+C to stop"
echo ""

cleanup() {
  echo ""
  echo "🛑 Stopping all runners..."
  kill $BACKEND_PID $FRONTEND_PID $PRISMA_PID $WIDGET_PID $DASHBOARD_PID 2>/dev/null
  sleep 0.5
  pkill -9 -f "npm run dev" 2>/dev/null
  pkill -9 -f "next dev" 2>/dev/null
  pkill -9 -f "tsx watch" 2>/dev/null
  pkill -9 -f "prisma studio" 2>/dev/null
  pkill -9 -f "storybook dev" 2>/dev/null
  pkill -9 -f "widget-src/build.js" 2>/dev/null
  pkill -9 -f "fswatch.*chatr" 2>/dev/null
  pkill -9 -f "playwright test" 2>/dev/null
  lsof -ti:3000 | xargs kill -9 2>/dev/null
  lsof -ti:3001 | xargs kill -9 2>/dev/null
  lsof -ti:3002 | xargs kill -9 2>/dev/null
  lsof -ti:5555 | xargs kill -9 2>/dev/null
  lsof -ti:6006 | xargs kill -9 2>/dev/null
  echo "🐘 Leaving native PostgreSQL and Redis running."
  echo "✅ All Chatr processes stopped."
  exit 0
}
trap cleanup INT TERM

# Wait
wait $BACKEND_PID $FRONTEND_PID $PRISMA_PID $WIDGET_PID
