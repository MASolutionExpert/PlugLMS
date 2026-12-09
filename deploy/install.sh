#!/usr/bin/env bash
# PlugLMS server installer - v3 (INSTALLER_VERSION=3.0.0)
#
# Design: no interactive menu, no package manager (never runs apt), no Docker
# installation. Prerequisites: Docker Engine + Compose v2. All images are
# pulled from GHCR only. Explicit subcommands: install, update, status, logs,
# backup, restore, doctor, uninstall, help.
#
# Usage: sudo deploy/install.sh <command> [options]

set -Eeuo pipefail

INSTALLER_VERSION="3.0.0"
DEFAULT_TAG="0.2.0-alpha.22"
DEFAULT_OWNER="masolutionexpert"
HEALTH_PATH="/api/health"
HEALTH_ATTEMPTS="${PLUGLMS_HEALTH_ATTEMPTS:-60}"
HEALTH_INTERVAL="${PLUGLMS_HEALTH_INTERVAL:-3}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${PLUGLMS_ENV_FILE:-${PROJECT_DIR}/deploy/.env}"
COMPOSE_FILE="${PLUGLMS_COMPOSE_FILE:-${PROJECT_DIR}/deploy/compose.yml}"
STATE_DIR="${PLUGLMS_STATE_DIR:-${PROJECT_DIR}/deploy/state}"
BACKUP_DIR="${PLUGLMS_BACKUP_DIR:-${STATE_DIR}/backups}"

OWNER="${PLUGLMS_OWNER:-${DEFAULT_OWNER}}"
TAG="${PLUGLMS_TAG:-${DEFAULT_TAG}}"
SERVICE=""
BACKUP_FILE=""
PURGE=0
ADMIN_PLAIN_PASSWORD=""

# ------------------------------------------------------------------ output --
log()  { printf '[pluglms] %s\n' "$*"; }
warn() { printf '[pluglms] WARNING: %s\n' "$*" >&2; }
die()  { printf '[pluglms] ERROR: %s\n' "$*" >&2; exit 1; }
step() { printf '\n[pluglms] == %s ==\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
PlugLMS installer v3

Usage: sudo install.sh <command> [options]

Commands:
  install   [--tag TAG]    Install the stack (preflight, pull, env, migrate, start)
  update    [--tag TAG]    Pull a new tag, migrate, restart
  status                   Show containers and health endpoint
  logs      [--service S]  Follow container logs
  backup    [--out FILE]   Dump the PostgreSQL database
  restore   --file FILE    Restore a database backup
  doctor                   Diagnose Docker, GHCR pull and the Docker Root Dir
  uninstall [--purge]      Stop the stack; --purge also removes volumes and .env
  help                     Show this help

Options:
  --tag TAG       Image tag (default: 0.2.0-alpha.22)
  --owner OWNER   GHCR owner (default: masolutionexpert)
  --service NAME  Compose service for logs
  --out FILE      Backup destination
  --file FILE     Backup file to restore
  --purge         Also delete volumes and the .env file
  -h, --help      Show this help
EOF
}

# ------------------------------------------------------------------- args --
parse_args() {
  [ $# -gt 0 ] || { usage; exit 2; }
  COMMAND="$1"; shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --tag)     TAG="${2:?--tag needs a value}"; shift 2 ;;
      --owner)   OWNER="${2:?--owner needs a value}"; shift 2 ;;
      --service) SERVICE="${2:?--service needs a value}"; shift 2 ;;
      --out)     BACKUP_FILE="${2:?--out needs a value}"; shift 2 ;;
      --file)    BACKUP_FILE="${2:?--file needs a value}"; shift 2 ;;
      --purge)   PURGE=1; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "Unknown option: $1 (run with --help)" ;;
    esac
  done
}

confirm() {
  [ "${PLUGLMS_ASSUME_YES:-0}" = "1" ] && return 0
  read -r -p "$1 [y/N] " reply || die "Aborted: no confirmation (use PLUGLMS_ASSUME_YES=1 for non-interactive runs)."
  case "$reply" in y|Y|yes|YES) return 0 ;; *) die "Aborted by user." ;; esac
}

# --------------------------------------------------------------- preflight --
# A read-only Docker Root Dir is the usual cause of
# "Error response from daemon: read-only file system" during pulls.
check_docker_root_writable() {
  local root probe
  root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
  [ -n "$root" ] || die "Cannot read the Docker Root Dir from 'docker info'."
  probe="${root}/.pluglms-write-probe"
  if ! printf 'probe' > "$probe" 2>/dev/null; then
    rm -f "$probe" 2>/dev/null || true
    die "Docker Root Dir '${root}' is not writable (read-only file system).

Docker cannot unpack images there, so every pull fails with:
  Error response from daemon: read-only file system

Fix it before re-running:
  1. Mount the filesystem holding '${root}' read-write.
  2. Or set a writable \"data-root\" in /etc/docker/daemon.json and restart Docker.
  3. Verify with: docker pull hello-world"
  fi
  rm -f "$probe" 2>/dev/null || true
}

preflight() {
  step "Preflight"
  [ "$(id -u)" -eq 0 ] || die "Run as root: sudo $0 ${COMMAND}"
  have docker || die "Docker Engine is not installed.

Install it manually per https://docs.docker.com/engine/install/ and re-run.
This installer never installs packages itself."

  docker info >/dev/null 2>&1 || die "Docker daemon is not running or not reachable.
Start it (systemctl start docker) and re-run."

  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is not available.

Install the Compose v2 plugin per https://docs.docker.com/compose/install/ and re-run.
This installer never installs packages itself."

  log "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo '?'), Compose $(docker compose version --short 2>/dev/null || echo '?')"
  check_docker_root_writable
  [ -f "$COMPOSE_FILE" ] || die "Compose file missing: ${COMPOSE_FILE}"
}

# ----------------------------------------------------------- images/pulls --
image_app()      { printf 'ghcr.io/%s/pluglms:%s' "$OWNER" "$TAG"; }
image_tools()    { printf 'ghcr.io/%s/pluglms-tools:%s' "$OWNER" "$TAG"; }
image_postgres() { printf 'ghcr.io/%s/pluglms-postgres:16-alpine' "$OWNER"; }

# GHCR only; Docker Hub is never used.
pull_image() {
  local image="$1"
  case "$image" in
    ghcr.io/*) log "Pulling ${image}"; docker pull "$image" \
      || die "Pull failed for ${image}.
If the error is 'read-only file system', fix the Docker Root Dir (see doctor).
Otherwise check GHCR access and the host firewall." ;;
    *) die "Refusing non-GHCR image '${image}'; only ghcr.io/* is allowed." ;;
  esac
}

pull_images() {
  step "Pull images (GHCR only)"
  pull_image "$(image_app)"
  pull_image "$(image_tools)"
  pull_image "$(image_postgres)"
}

# ---------------------------------------------------------------- compose --
compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

require_env_file() {
  [ -f "$ENV_FILE" ] || die "No environment file at ${ENV_FILE}. Run 'install.sh install' first."
}

env_value() { grep -E "^${1}=" "$ENV_FILE" 2>/dev/null | tail -n1 | cut -d= -f2-; }

env_set() {
  local key="$1" value="$2"
  if grep -qE "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" >> "$ENV_FILE"
  fi
}

env_unset() { sed -i "/^${1}=/d" "$ENV_FILE"; }

app_port() { env_value APP_PORT || true; }

# ----------------------------------------------------------- status/logs --
cmd_status() {
  step "Status"
  [ -f "$ENV_FILE" ] || { log "Not installed (no ${ENV_FILE})."; return 0; }
  compose ps || true
  local port; port="$(app_port)"; port="${port:-8080}"
  if curl -fsS --max-time 5 "http://127.0.0.1:${port}${HEALTH_PATH}" >/dev/null 2>&1; then
    log "Health endpoint: OK (http://127.0.0.1:${port}${HEALTH_PATH})"
  else
    warn "Health endpoint not reachable on port ${port}. Check 'logs'."
  fi
}

cmd_logs() {
  step "Logs"
  require_env_file
  if [ -n "$SERVICE" ]; then compose logs --tail=200 -f "$SERVICE"; else compose logs --tail=200 -f; fi
}

# ---------------------------------------------------------------- backups --
cmd_backup() {
  step "Backup database"
  require_env_file
  mkdir -p "$BACKUP_DIR"
  local out="${BACKUP_FILE:-${BACKUP_DIR}/pluglms-backup-$(date -u +%Y%m%dT%H%M%SZ).sql}"
  log "Writing ${out}"
  compose exec -T db pg_dump -U "$(env_value POSTGRES_USER)" -d "$(env_value POSTGRES_DB)" --clean --if-exists > "$out" \
    || die "pg_dump failed."
  log "Backup written to ${out}"
}

cmd_restore() {
  step "Restore database"
  require_env_file
  [ -n "$BACKUP_FILE" ] || die "restore requires --file FILE"
  [ -f "$BACKUP_FILE" ] || die "Backup file not found: ${BACKUP_FILE}"
  confirm "Overwrite the current '$(env_value POSTGRES_DB)' database? Continue?" || exit 0
  compose exec -T db psql -U "$(env_value POSTGRES_USER)" -d "$(env_value POSTGRES_DB)" -v ON_ERROR_STOP=1 < "$BACKUP_FILE" \
    || die "Restore failed."
  log "Restore complete."
}

# ----------------------------------------------------------------- doctor --
cmd_doctor() {
  step "Doctor"
  log "Installer version: ${INSTALLER_VERSION}"
  log "Target tag: ${TAG} (owner: ${OWNER})"
  have docker && log "docker binary: OK" || warn "docker binary: MISSING"
  docker info >/dev/null 2>&1 && log "docker daemon: OK" || warn "docker daemon: NOT REACHABLE"
  docker compose version >/dev/null 2>&1 && log "compose v2: OK" || warn "compose v2: MISSING"
  local root
  root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
  log "Docker Root Dir: ${root:-unknown}"
  if [ -n "$root" ] && printf 'probe' > "${root}/.pluglms-write-probe" 2>/dev/null; then
    rm -f "${root}/.pluglms-write-probe"
    log "Docker Root Dir writable: YES"
  else
    warn "Docker Root Dir writable: NO (pulls fail with 'read-only file system')"
  fi
  docker pull "$(image_postgres)" >/dev/null 2>&1 && log "GHCR pull: OK" || warn "GHCR pull: FAILED"
  [ -f "$ENV_FILE" ] && log "env file: ${ENV_FILE}" || log "env file: not created yet"
  [ -f "$COMPOSE_FILE" ] && log "compose file: OK" || warn "compose file missing: ${COMPOSE_FILE}"
  [ -f "$ENV_FILE" ] && compose ps || true
}

# ---------------------------------------------------------------- install --
random_hex() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# Generates deploy/.env (0600). Super-admin password is written only in its
# encrypted form; the plain value is shown once in the install summary.
write_env() {
  local pg settings otp jwt_a jwt_r
  pg="$(random_hex)"; settings="$(random_hex)"; otp="$(random_hex)"
  jwt_a="$(random_hex)"; jwt_r="$(random_hex)"
  ADMIN_PLAIN_PASSWORD="$(random_hex)"
  cat > "$ENV_FILE" <<EOF
# PlugLMS deployment config - generated by install.sh v${INSTALLER_VERSION}. Do not commit.
NODE_ENV=production
IMAGE_TAG=${TAG}
GHCR_OWNER=${OWNER}
POSTGRES_IMAGE=ghcr.io/${OWNER}/pluglms-postgres:16-alpine
POSTGRES_USER=pluglms
POSTGRES_PASSWORD=${pg}
POSTGRES_DB=pluglms
DATABASE_URL=postgresql://pluglms:${pg}@db:5432/pluglms?schema=public
SETTINGS_ENCRYPTION_KEY=${settings}
OTP_PEPPER=${otp}
JWT_ACCESS_SECRET=${jwt_a}
JWT_REFRESH_SECRET=${jwt_r}
APP_PORT=8080
APP_BIND=0.0.0.0
APP_ORIGIN=http://localhost:8080
ALLOW_CONSOLE_SMS=true
SMS_PROVIDER=console
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PHONE=
SUPER_ADMIN_PASSWORD_ENCRYPTED=
EOF
  chmod 600 "$ENV_FILE"
  log "Wrote ${ENV_FILE} (0600)"
}

# Encrypts via the tools container and stores only the cipher text in .env.
encrypt_admin_password() {
  local plain="$1" encrypted
  [ -n "$plain" ] || return 0
  env_set NEW_SUPER_ADMIN_PASSWORD "$plain"
  encrypted="$(compose run --rm -T migrate node scripts/rotate-super-admin-password.js --encrypt-only 2>/dev/null \
    | sed -n 's/^ENCRYPTED=//p' | tail -n 1)"
  env_unset NEW_SUPER_ADMIN_PASSWORD
  [ -n "$encrypted" ] || return 1
  env_set SUPER_ADMIN_PASSWORD_ENCRYPTED "$encrypted"
}

cmd_install() {
  step "Install PlugLMS (tag ${TAG})"
  preflight
  mkdir -p "$STATE_DIR" "$BACKUP_DIR"
  pull_images

  if [ -f "$ENV_FILE" ]; then
    log "Existing ${ENV_FILE} kept; updating IMAGE_TAG only."
    env_set IMAGE_TAG "$TAG"
  else
    write_env
  fi

  step "Start database"
  compose up -d db

  if [ -n "${ADMIN_PLAIN_PASSWORD:-}" ]; then
    encrypt_admin_password "$ADMIN_PLAIN_PASSWORD" \
      || die "Could not encrypt the super-admin password (tools image or compose failed)."
  fi

  step "Migrate and start the application"
  compose up -d

  local port i; port="$(app_port)"; port="${port:-8080}"
  for i in $(seq 1 "$HEALTH_ATTEMPTS"); do
    if curl -fsS --max-time 5 "http://127.0.0.1:${port}${HEALTH_PATH}" >/dev/null 2>&1; then
      log "Health check passed."
      cmd_status
      if [ -n "${ADMIN_PLAIN_PASSWORD:-}" ]; then
        log "Super admin user: $(env_value SUPER_ADMIN_USERNAME)"
        log "Super admin password: ${ADMIN_PLAIN_PASSWORD} (shown once - store it now)"
      fi
      return 0
    fi
    sleep "$HEALTH_INTERVAL"
  done
  die "Application not healthy in time. Run: $0 logs"
}

# ----------------------------------------------------------------- update --
cmd_update() {
  step "Update to tag ${TAG}"
  preflight
  require_env_file
  pull_images
  local previous; previous="$(env_value IMAGE_TAG)"; previous="${previous:-unknown}"
  env_set IMAGE_TAG "$TAG"
  step "Migrate and restart"
  compose up -d
  cmd_status
  log "Updated ${previous} -> ${TAG}."
}

# -------------------------------------------------------------- uninstall --
cmd_uninstall() {
  step "Uninstall"
  require_env_file
  if [ "$PURGE" -eq 1 ]; then
    confirm "Remove all containers, volumes and ${ENV_FILE}? Continue?" || exit 0
    compose down -v --remove-orphans || true
    rm -f "$ENV_FILE"
    log "Removed containers, volumes and ${ENV_FILE}."
  else
    compose down --remove-orphans || true
    log "Stack stopped. Data and ${ENV_FILE} kept (use --purge to remove)."
  fi
}

# ------------------------------------------------------------------- main --
main() {
  parse_args "$@"
  case "$COMMAND" in
    install)   cmd_install ;;
    update)    cmd_update ;;
    status)    cmd_status ;;
    logs)      cmd_logs ;;
    backup)    cmd_backup ;;
    restore)   cmd_restore ;;
    doctor)    cmd_doctor ;;
    uninstall) cmd_uninstall ;;
    help|-h|--help) usage ;;
    *) usage; die "Unknown command: ${COMMAND}" ;;
  esac
}

# Sourceable by the test harness: main runs only when executed directly.
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  main "$@"
fi
