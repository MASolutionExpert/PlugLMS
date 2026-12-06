#!/usr/bin/env bash
# ===============================================================
#  PlugLMS — install script
#  Usage: bash deploy/install.sh
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT_DIR="$(pwd)"

log()  { echo -e "\033[1;36m[PlugLMS]\033[0m $*"; }
err()  { echo -e "\033[1;31m[error]\033[0m $*" >&2; }

# ── 1) Check prerequisites ───────────────────────────────────
command -v docker >/dev/null 2>&1 || { err "Docker is not installed. Install Docker first: https://docs.docker.com/engine/install/"; exit 1; }
if docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE="docker-compose"
else
  err "Docker Compose not found."; exit 1
fi

# ── 2) Generate .env if it does not exist ────────────────────
if [ ! -f .env ]; then
  log "Generating .env with random secrets..."
  gen()   { head -c 48 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 48; }
  hex32() { head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; }   # 32 hex chars for AES-256
  PGPASS="$(gen)"
  SUPER_PASS="$(gen)"
  ENC_KEY="$(hex32)"
  # Read the image tag from package.json (falls back below if not found).
  IMAGE_TAG="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)"
  IMAGE_TAG="${IMAGE_TAG:-0.2.0-alpha.7}"
  GHCR_OWNER="MASolutionExpert"
  cat > .env <<EOF
NODE_ENV=production
APP_PORT=8080
APP_ORIGIN=
POSTGRES_USER=pluglms
POSTGRES_PASSWORD=${PGPASS}
POSTGRES_DB=pluglms
DATABASE_URL=postgresql://pluglms:${PGPASS}@db:5432/pluglms?schema=public
JWT_ACCESS_SECRET=$(gen)
JWT_REFRESH_SECRET=$(gen)
SETTINGS_ENCRYPTION_KEY=${ENC_KEY}
SUPER_ADMIN_USERNAME=superadmin
SUPER_ADMIN_PASSWORD=${SUPER_PASS}
SUPER_ADMIN_PHONE=
SMS_PROVIDER=console
KAVENEGAR_API_KEY=
KAVENEGAR_SENDER=
PLUGNMEET_BASE_URL=
PLUGNMEET_API_KEY=
PLUGNMEET_API_SECRET=
IMAGE_TAG=${IMAGE_TAG}
# Data-retention housekeeping: run the prune every 6 hours inside the container.
MAINTENANCE_INTERVAL_HOURS=6
GHCR_OWNER=${GHCR_OWNER}
EOF
  chmod 600 .env
  log ".env created (mode 600)."
else
  log ".env already exists; reusing it."
fi

# shellcheck disable=SC1091
set -a; source .env; set +a

if [ -z "${SUPER_ADMIN_PASSWORD}" ]; then
  err "SUPER_ADMIN_PASSWORD is empty in .env; set a value first."
  exit 1
fi

# ── 3) Start the services ─────────────────────────────────
log "Starting containers (PostgreSQL + app)..."
$COMPOSE up -d

HEALTH_URL="http://127.0.0.1:${APP_PORT:-8080}/api/health"
if command -v curl >/dev/null 2>&1; then
  http_ok() { curl -fsS -o /dev/null "$1"; }
elif command -v wget >/dev/null 2>&1; then
  http_ok() { wget -q -O /dev/null "$1"; }
else
  err "Neither curl nor wget is available on the server; at least one is required."
  exit 1
fi

log "Waiting for the app to become ready and apply migrations..."
for i in $(seq 1 60); do
  if http_ok "$HEALTH_URL"; then
    READY=1; break
  fi
  sleep 2
done

if [ "${READY:-0}" = "1" ]; then
  log "Installation complete."
  echo "--------------------------------------------------"
  echo "  System URL:   http://SERVER_IP:${APP_PORT:-8080}"
  echo "  Username:     ${SUPER_ADMIN_USERNAME}"
  echo "  Password:     ${SUPER_ADMIN_PASSWORD}   (stored in .env)"
  echo "-------------------------------------------------------"
  echo "  After logging in, configure SMS and webinar (PlugNmeet) from Super Admin -> Settings."
else
  err "The app did not become ready within 120 seconds. Logs: $COMPOSE logs -f app"
  exit 1
fi
