#!/usr/bin/env bash
# =============================================================================
#  PlugLMS server installer (v2)
#
#  One script installs, updates and operates PlugLMS on a Linux server:
#
#    * host: Docker Engine and the Compose v2 plugin, installed with regional
#      mirrors so an unreachable apt mirror cannot break the installation
#    * database: PostgreSQL 16 as a Compose service, its data in a named
#      Docker volume. PostgreSQL is never installed as a host package.
#    * application: the GHCR release images (runtime + tools); migrations and
#      seed run in a one-shot tools container, the app runs behind it
#
#  Commands:
#    install      prepare the host, write the .env, pull images, migrate, start
#    update       back up, pull a new tag, migrate, recreate, verify (auto rollback)
#    rollback     go back to the previous tag (schema aware)
#    backup       write a database dump
#    restore      restore a database dump
#    import-db    import a legacy host database into the container database
#    status       what is running
#    logs         container logs
#    doctor       diagnose host and deployment
#    uninstall    stop and remove the stack (--purge also removes the data)
#    menu         interactive menu (default on a terminal)
#
#  Deployment state lives in /opt/pluglms:
#    .env        configuration and secrets (0600)
#    compose.yml stack definition of the deployed release
#    install.sh  installer of the deployed release
#    backups/    database dumps and rollback manifests
# =============================================================================

set -Eeuo pipefail

INSTALLER_VERSION="2.0.0"
DEFAULT_TAG="0.2.0-alpha.21"
RELEASE_REPO="MASolutionExpert/PlugLMS"
RAW_BASE="https://raw.githubusercontent.com/${RELEASE_REPO}"
API_BASE="https://api.github.com/repos/${RELEASE_REPO}"
DEFAULT_GHCR_OWNER="masolutionexpert"
HEALTH_PATH="/api/health"

# Timeouts of the start-up probes. They can be raised on a slow server.
HEALTH_ATTEMPTS="${PLUGLMS_HEALTH_ATTEMPTS:-90}"
HEALTH_INTERVAL="${PLUGLMS_HEALTH_INTERVAL:-3}"
DB_WAIT_ATTEMPTS="${PLUGLMS_DB_WAIT_ATTEMPTS:-60}"
DB_WAIT_INTERVAL="${PLUGLMS_DB_WAIT_INTERVAL:-2}"

# The apt locations of the Docker repository (overridable for the tests).
APT_KEYRING_DIR="${PLUGLMS_APT_KEYRING_DIR:-/etc/apt/keyrings}"
APT_SOURCES_DIR="${PLUGLMS_APT_SOURCES_DIR:-/etc/apt/sources.list.d}"

STATE_DIR="${PLUGLMS_HOME:-/opt/pluglms}"
ENV_FILE="${STATE_DIR}/.env"
COMPOSE_FILE="${STATE_DIR}/compose.yml"
INSTALLER_COPY="${STATE_DIR}/install.sh"
BACKUP_DIR="${STATE_DIR}/backups"
LOG_DIR="${STATE_DIR}/logs"
COMPOSE_PROJECT="pluglms"

DOCKER_MIRRORS_DEFAULT=(
  "https://download.docker.com"
  "https://mirrors.aliyun.com/docker-ce"
  "https://mirrors.cloud.tencent.com/docker-ce"
)

# The mirror list can be replaced with a comma separated list, for example
# PLUGLMS_DOCKER_MIRRORS=https://mirror.example.com/docker-ce
if [ -n "${PLUGLMS_DOCKER_MIRRORS:-}" ]; then
  IFS=',' read -r -a DOCKER_MIRRORS <<< "${PLUGLMS_DOCKER_MIRRORS}"
else
  DOCKER_MIRRORS=("${DOCKER_MIRRORS_DEFAULT[@]}")
fi

# The apt calls never wait for a broken mirror forever.
APT_OPTIONS=(
  -o "Acquire::http::Timeout=15"
  -o "Acquire::https::Timeout=15"
  -o "Acquire::Retries=1"
)

ASSUME_YES="${PLUGLMS_ASSUME_YES:-0}"
TARGET_TAG=""
SERVICE_FILTER=""
RESTORE_FILE=""
IMPORT_SOURCE=""
PURGE=0
SKIP_SELF_UPDATE="${PLUGLMS_SKIP_SELF_UPDATE:-0}"

# ── output helpers ──────────────────────────────────────────────────────────
if [ -t 1 ]; then
  C_RESET=$'\033[0m'; C_BLUE=$'\033[34m'; C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'; C_RED=$'\033[31m'; C_DIM=$'\033[2m'
else
  C_RESET=""; C_BLUE=""; C_GREEN=""; C_YELLOW=""; C_RED=""; C_DIM=""
fi

info() { printf '%s==>%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
ok()   { printf '%s  ok%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%swarn%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
err()  { printf '%sfail%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; }
note() { printf '%s    %s%s\n' "$C_DIM" "$*" "$C_RESET"; }
die()  { err "$*"; exit 1; }

on_error() {
  local code=$? line=$1
  err "unexpected failure at line ${line} (exit ${code})"
  exit "$code"
}
trap 'on_error $LINENO' ERR

have() { command -v "$1" >/dev/null 2>&1; }
have_cmd() { command -v "$1" >/dev/null 2>&1; }

confirm() {
  [ "$ASSUME_YES" -eq 1 ] && return 0
  local answer=""
  printf '%s' "$1 [y/N] "
  read -r answer || answer=""
  case "$answer" in
    y|Y|yes|YES|Yes) return 0 ;;
    *) return 1 ;;
  esac
}

# ── small utilities ─────────────────────────────────────────────────────────
random_alnum() {
  local length="${1:-32}" out="" i
  if have openssl; then
    out="$(openssl rand -hex "$((length / 2))")"
  else
    out="$(head -c "$length" /dev/urandom | od -An -tx1 | tr -d ' \n')"
  fi
  printf '%s' "${out:0:length}"
}

random_password() {
  local length="${1:-24}" out="" i chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  for ((i = 0; i < length; i++)); do
    local idx=$(( RANDOM % ${#chars} ))
    out+="${chars:idx:1}"
  done
  printf '%s' "$out"
}

url_encode() {
  local input="$1" out="" i c
  for ((i = 0; i < ${#input}; i++)); do
    c="${input:i:1}"
    case "$c" in
      [a-zA-Z0-9.~_-]) out+="$c" ;;
      *) out+=$(printf '%%%02X' "'$c") ;;
    esac
  done
  printf '%s' "$out"
}

url_decode() {
  local input="$1" out="" i c
  for ((i = 0; i < ${#input}; i++)); do
    c="${input:i:1}"
    if [ "$c" = "%" ] && [ $((i + 2)) -lt ${#input} ]; then
      out+="$(printf '%b' "\\x${input:i+1:2}")"
      i=$((i + 2))
    else
      out+="$c"
    fi
  done
  printf '%s' "$out"
}

# ── environment file (the deployment .env) ──────────────────────────────────
ensure_state_dirs() {
  mkdir -p "$STATE_DIR" "$BACKUP_DIR" "$LOG_DIR"
  chmod 700 "$STATE_DIR" "$BACKUP_DIR" "$LOG_DIR"
  [ -f "$ENV_FILE" ] && chmod 600 "$ENV_FILE"
}

env_get() {
  local key="$1"
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^${key}=//p" "$ENV_FILE" | tail -n 1 | sed "s/^'//; s/'$//"
}

env_set() {
  local key="$1" value="$2" tmp
  ensure_state_dirs
  [ -f "$ENV_FILE" ] || : > "$ENV_FILE"
  tmp="$(mktemp)"
  awk -v k="$key" -v v="'$value'" '
    BEGIN { done = 0 }
    index($0, k "=") == 1 { if (!done) { print k "=" v; done = 1 } next }
    { print }
  ' "$ENV_FILE" > "$tmp"
  if ! grep -q "^${key}=" "$tmp"; then
    printf "%s='%s'\n" "$key" "$value" >> "$tmp"
  fi
  mv "$tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

env_unset() {
  local key="$1" tmp
  [ -f "$ENV_FILE" ] || return 0
  tmp="$(mktemp)"
  awk -v k="$key" 'index($0, k "=") != 1 { print }' "$ENV_FILE" > "$tmp"
  mv "$tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

env_exists() {
  [ -f "$ENV_FILE" ] && grep -q "^$1=" "$ENV_FILE"
}

# ── compose wrapper ─────────────────────────────────────────────────────────
COMPOSE_CMD=()
compose() {
  if [ ${#COMPOSE_CMD[@]} -eq 0 ]; then
    if have docker && docker compose version >/dev/null 2>&1; then
      COMPOSE_CMD=(docker compose)
    elif have docker-compose; then
      COMPOSE_CMD=(docker-compose)
    else
      die "Docker Compose is not available. Run: bash deploy/install.sh doctor"
    fi
  fi
  "${COMPOSE_CMD[@]}" --project-name "$COMPOSE_PROJECT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

require_root() {
  [ "$(id -u)" -eq 0 ] || die "This command must run as root. Try: sudo bash deploy/install.sh $*"
}

# ── docker installation (with mirrors) ──────────────────────────────────────
docker_installed() {
  have docker && docker info >/dev/null 2>&1
}

docker_daemon_running() {
  have docker && docker info >/dev/null 2>&1
}

install_docker_apt() {
  local base distro codename arch keyring
  distro="$(. /etc/os-release 2>/dev/null && echo "${ID:-debian}")"
  codename="$(. /etc/os-release 2>/dev/null && echo "${VERSION_CODENAME:-}")"
  arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
  [ -n "$codename" ] || return 1
  mkdir -p "$APT_KEYRING_DIR" "$APT_SOURCES_DIR"
  keyring="${APT_KEYRING_DIR}/docker.asc"
  for base in "${DOCKER_MIRRORS[@]}"; do
    info "Trying Docker repository mirror: ${base}"
    if curl -fsSL --connect-timeout 10 "${base}/linux/${distro}/gpg" -o "$keyring"; then
      printf 'deb [arch=%s signed-by=%s] %s/linux/%s %s stable\n' \
        "$arch" "$keyring" "$base" "$distro" "$codename" > "${APT_SOURCES_DIR}/docker.list"
      # Only the Docker repository is refreshed: an unrelated broken source in
      # the host configuration must not block the installation.
      if apt-get update -y "${APT_OPTIONS[@]}" -o Dir::Etc::sourcelist="${APT_SOURCES_DIR}/docker.list" \
          -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 >/dev/null 2>&1; then
        if DEBIAN_FRONTEND=noninteractive apt-get install -y "${APT_OPTIONS[@]}" \
          docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin; then
          return 0
        fi
      fi
    fi
  done
  rm -f "${APT_SOURCES_DIR}/docker.list"
  return 1
}

install_docker_script() {
  info "Installing Docker with the official script"
  if curl -fsSL --connect-timeout 15 https://get.docker.com -o /tmp/get-docker.sh; then
    if sh /tmp/get-docker.sh; then
      rm -f /tmp/get-docker.sh
      return 0
    fi
    rm -f /tmp/get-docker.sh
  fi
  return 1
}

install_docker_static() {
  local arch version base url tmp
  case "$(uname -m)" in
    x86_64) arch="x86_64" ;;
    aarch64|arm64) arch="aarch64" ;;
    *) return 1 ;;
  esac
  version="${DOCKER_STATIC_VERSION:-27.3.1}"
  tmp="/tmp/docker-${version}.tgz"
  for base in "${DOCKER_MIRRORS[@]}"; do
    url="${base}/linux/static/stable/${arch}/docker-${version}.tgz"
    info "Trying static Docker binaries: ${base}"
    if curl -fsSL --connect-timeout 15 "$url" -o "$tmp"; then
      tar -xzf "$tmp" -C /tmp
      install -m 0755 /tmp/docker/docker /usr/local/bin/docker
      install -m 0755 /tmp/docker/dockerd /usr/local/bin/dockerd
      install -m 0755 /tmp/docker/containerd /usr/local/bin/containerd
      install -m 0755 /tmp/docker/runc /usr/local/bin/runc
      rm -rf "$tmp" /tmp/docker
      mkdir -p /etc/systemd/system/docker.service.d
      cat > /etc/systemd/system/docker.service.d/mirror.conf <<'EOF'
[Service]
ExecStart=
ExecStart=/usr/local/bin/dockerd --registry-mirror=https://docker.m.daocloud.io
EOF
      systemctl daemon-reload
      systemctl enable --now containerd docker
      return 0
    fi
  done
  rm -f "$tmp"
  return 1
}

ensure_docker() {
  if docker_daemon_running; then
    ok "Docker is available: $(docker --version)"
    return 0
  fi
  if have docker && ! docker_daemon_running; then
    warn "Docker is installed but the daemon is not running; trying to start it"
    systemctl enable --now docker >/dev/null 2>&1 || service docker start >/dev/null 2>&1 || true
    if docker_daemon_running; then
      ok "Docker daemon started"
      return 0
    fi
  fi
  info "Installing Docker Engine"
  if have apt-get; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y "${APT_OPTIONS[@]}" >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y "${APT_OPTIONS[@]}" ca-certificates curl gnupg >/dev/null 2>&1 || true
    install_docker_apt && ok "Docker Engine installed" && return 0
  fi
  install_docker_script && ok "Docker Engine installed" && return 0
  install_docker_static && ok "Docker Engine installed" && return 0
  die "Docker could not be installed. Install Docker Engine 24+ manually, then run this script again."
}

ensure_compose() {
  if docker compose version >/dev/null 2>&1 || have docker-compose; then
    ok "Docker Compose is available"
    return 0
  fi
  info "Installing the Docker Compose v2 plugin"
  local arch version url tmp
  case "$(uname -m)" in
    x86_64) arch="x86_64" ;;
    aarch64|arm64) arch="aarch64" ;;
    *) arch="x86_64" ;;
  esac
  version="${COMPOSE_VERSION:-v2.29.7}"
  tmp="/usr/local/lib/docker/cli-plugins"
  mkdir -p "$tmp"
  url="https://github.com/docker/compose/releases/download/${version}/docker-compose-linux-${arch}"
  if curl -fsSL --connect-timeout 20 "$url" -o "${tmp}/docker-compose"; then
    chmod 0755 "${tmp}/docker-compose"
    ok "Docker Compose installed"
    return 0
  fi
  die "Docker Compose could not be installed. Install the Compose v2 plugin manually, then run this script again."
}

# ── release files (compose.yml / install.sh of a tag) ───────────────────────
release_ref() { printf 'v%s' "$1"; }

fetch_to_file() {
  # fetch_to_file <remote relative path> <destination> <git ref>
  local remote="$1" dest="$2" ref="$3" url tmp
  tmp="$(mktemp)"
  for url in \
    "${RAW_BASE}/${ref}/${remote}" \
    "${API_BASE}/contents/${remote}?ref=${ref}"; do
    if [[ "$url" == "${API_BASE}"* ]]; then
      if curl -fsSL --connect-timeout 15 -H "Accept: application/vnd.github.raw" "$url" -o "$tmp"; then
        if [ -s "$tmp" ] && ! grep -q '"type": *"file"' "$tmp"; then
          mv "$tmp" "$dest"; return 0
        fi
      fi
    else
      if curl -fsSL --connect-timeout 15 "$url" -o "$tmp" && [ -s "$tmp" ]; then
        mv "$tmp" "$dest"; return 0
      fi
    fi
  done
  rm -f "$tmp"
  return 1
}

fetch_release_file() {
  # fetch_release_file <remote relative path> <destination> <tag>
  local remote="$1" dest="$2" tag="$3" ref
  ref="$(release_ref "$tag")"
  if fetch_to_file "$remote" "$dest" "$ref"; then
    return 0
  fi
  # fall back to the copy that ships next to this script
  local local_copy
  local_copy="$(dirname "${BASH_SOURCE[0]}")/$(basename "$remote")"
  if [ -f "$local_copy" ]; then
    cp "$local_copy" "$dest"
    warn "Download failed; using the local copy of $(basename "$remote")"
    return 0
  fi
  return 1
}

fetch_compose_file() {
  # fetch_compose_file <tag>
  local tag="$1" tmp
  tmp="$(mktemp)"
  if fetch_release_file "deploy/compose.yml" "$tmp" "$tag"; then
    mv "$tmp" "$COMPOSE_FILE"
    ok "Stack definition loaded for ${tag}"
    return 0
  fi
  rm -f "$tmp"
  return 1
}

# ── release metadata ────────────────────────────────────────────────────────
latest_release_tag() {
  # the newest published release, prereleases included
  local body tag
  body="$(curl -fsSL --connect-timeout 15 "${API_BASE}/releases?per_page=10" 2>/dev/null || true)"
  tag="$(printf '%s' "$body" | tr ',' '\n' | sed -n 's/.*"tag_name" *: *"\([^"]*\)".*/\1/p' | head -n 1)"
  [ -n "$tag" ] || return 1
  printf '%s' "${tag#v}"
}

release_notes() {
  local tag="$1" body
  body="$(curl -fsSL --connect-timeout 15 "${API_BASE}/releases/tags/$(release_ref "$tag")" 2>/dev/null || true)"
  if [ -n "$body" ]; then
    printf '%s' "$body" | sed -n '/"body" *: *"/,/"/p' | sed -e 's/\\r$//' -e 's/\\n/\n/g' -e 's/\\"/"/g' -e 's/^"body" *: *"//' -e 's/", *$//' | sed -n '1,40p'
  fi
}

# ── images ──────────────────────────────────────────────────────────────────
app_image() { printf 'ghcr.io/%s/pluglms:%s' "$(env_get GHCR_OWNER)" "$1"; }
tools_image() { printf 'ghcr.io/%s/pluglms-tools:%s' "$(env_get GHCR_OWNER)" "$1"; }
db_image() { env_get POSTGRES_IMAGE; }

pull_image() {
  # pull_image <image> ; tries the GHCR mirror first, then Docker Hub
  local image="$1" fallback=""
  case "$image" in
    ghcr.io/*/pluglms-postgres:*) fallback="postgres:${image##*:}" ;;
  esac
  if docker pull "$image"; then
    return 0
  fi
  if [ -n "$fallback" ]; then
    warn "Could not pull ${image}; trying ${fallback}"
    if docker pull "$fallback"; then
      env_set POSTGRES_IMAGE "$fallback"
      sed -i "s|^image: .*pluglms-postgres:.*|image: ${fallback}|" "$COMPOSE_FILE" 2>/dev/null || true
      return 0
    fi
  fi
  return 1
}

pull_images() {
  local tag="$1"
  info "Pulling the release images for ${tag}"
  pull_image "$(app_image "$tag")" || die "The application image for ${tag} could not be pulled."
  pull_image "$(tools_image "$tag")" || die "The tools image for ${tag} could not be pulled."
  pull_image "$(db_image)" || die "The PostgreSQL image could not be pulled."
  ok "Images are ready"
}

# ── database helpers (everything runs inside the database container) ────────
db_user() { env_get POSTGRES_USER; }
db_name() { env_get POSTGRES_DB; }

db_psql() {
  compose exec -T db psql -v ON_ERROR_STOP=1 -U "$(db_user)" -d "$(db_name)" "$@"
}

db_alive() {
  compose exec -T db pg_isready -U "$(db_user)" -d "$(db_name)" >/dev/null 2>&1
}

wait_for_db() {
  local i=0
  while [ $i -lt "$DB_WAIT_ATTEMPTS" ]; do
    if db_alive; then return 0; fi
    i=$((i + 1)); sleep "$DB_WAIT_INTERVAL"
  done
  return 1
}

db_dump() {
  # db_dump <destination file>
  local dest="$1"
  compose exec -T db pg_dump -U "$(db_user)" -d "$(db_name)" \
    --clean --if-exists --no-owner --no-privileges > "$dest"
}

db_restore() {
  # db_restore <source file> ; plain SQL or gzipped SQL
  local src="$1"
  [ -f "$src" ] || die "Backup file not found: ${src}"
  case "$src" in
    *.gz) gunzip -c "$src" | db_psql -f - ;;
    *) db_psql -f - < "$src" ;;
  esac
}

applied_migrations() {
  db_psql -t -A -c \
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name;" \
    2>/dev/null || true
}

image_migrations() {
  # migration folders shipped in the tools image
  local image
  image="$(tools_image "${1:-$(env_get IMAGE_TAG)}")"
  docker run --rm --entrypoint sh "$image" -c \
    'ls -1 /app/prisma/migrations 2>/dev/null | grep -v "^$" || true' 2>/dev/null || true
}

# ── backups and rollback manifests ──────────────────────────────────────────
new_backup() {
  # new_backup <reason> ; sets BACKUP_FILE
  local reason="$1" stamp
  ensure_state_dirs
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  BACKUP_FILE="${BACKUP_DIR}/${stamp}-${reason}.sql"
  info "Creating a database backup: $(basename "$BACKUP_FILE")" >&2
  db_dump "$BACKUP_FILE" || die "The database backup failed; nothing was changed."
  gzip -f "$BACKUP_FILE" 2>/dev/null || true
  BACKUP_FILE="${BACKUP_FILE}.gz"
  ok "Backup written: ${BACKUP_FILE}" >&2
}

list_backups() {
  [ -d "$BACKUP_DIR" ] || return 0
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name '*.sql' -o -name '*.sql.gz' \) 2>/dev/null | sort
}

resolve_backup_file() {
  local candidate="$1" file
  if [ -n "$candidate" ]; then
    if [ -f "$candidate" ]; then printf '%s' "$candidate"; return 0; fi
    file="$(find "$BACKUP_DIR" -maxdepth 1 -name "${candidate}*" -type f 2>/dev/null | sort | tail -n 1)"
    if [ -n "$file" ]; then printf '%s' "$file"; return 0; fi
    return 1
  fi
  file="$(list_backups | tail -n 1)"
  [ -n "$file" ] || return 1
  printf '%s' "$file"
}

write_rollback_manifest() {
  # write_rollback_manifest <from tag> <to tag> <backup file>
  local from="$1" to="$2" backup="$3" manifest
  ensure_state_dirs
  manifest="${BACKUP_DIR}/rollback-${to}.manifest"
  {
    printf 'from_tag=%s\n' "$from"
    printf 'to_tag=%s\n' "$to"
    printf 'backup=%s\n' "$backup"
    printf 'created_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$manifest"
  ok "Rollback manifest written: $(basename "$manifest")"
}

BACKUP_FILE=""

read_manifest_value() {
  local manifest="$1" key="$2"
  [ -f "$manifest" ] || return 1
  sed -n "s/^${key}=//p" "$manifest" | tail -n 1
}

# ── the deployment .env ─────────────────────────────────────────────────────
write_fresh_env() {
  local tag="$1" password
  password="$(random_password 24)"
  cat > "$ENV_FILE" <<EOF
# PlugLMS deployment configuration
# Generated by deploy/install.sh v${INSTALLER_VERSION} on $(date -u +%Y-%m-%dT%H:%M:%SZ)
NODE_ENV=production
IMAGE_TAG=${tag}
GHCR_OWNER=${DEFAULT_GHCR_OWNER}
POSTGRES_IMAGE=ghcr.io/${DEFAULT_GHCR_OWNER}/pluglms-postgres:16-alpine
POSTGRES_USER=pluglms
POSTGRES_PASSWORD=$(random_alnum 28)
POSTGRES_DB=pluglms
APP_PORT=8080
APP_BIND=0.0.0.0
APP_ORIGIN=http://localhost:8080
SETTINGS_ENCRYPTION_KEY=$(random_alnum 32)
OTP_PEPPER=$(random_alnum 32)
JWT_ACCESS_SECRET=$(random_alnum 48)
JWT_REFRESH_SECRET=$(random_alnum 48)
ALLOW_CONSOLE_SMS=true
SMS_PROVIDER=console
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PHONE=
SUPER_ADMIN_PASSWORD_ENCRYPTED=
EOF
  chmod 600 "$ENV_FILE"
  SUPER_ADMIN_PLAIN_PASSWORD="$password"
  ok "A new configuration was written to ${ENV_FILE}"
}

migrate_legacy_env() {
  # migrate_legacy_env <legacy .env> <tag>
  local legacy="$1" tag="$2" key value legacy_url
  legacy_url="$(sed -n 's/^DATABASE_URL=//p' "$legacy" | tail -n 1 | sed "s/^'//; s/'$//")"
  {
    printf '# PlugLMS deployment configuration\n'
    printf '# Migrated from the previous installer on %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'NODE_ENV=production\n'
    printf 'IMAGE_TAG=%s\n' "$tag"
    printf 'GHCR_OWNER=%s\n' "$DEFAULT_GHCR_OWNER"
    printf 'POSTGRES_IMAGE=ghcr.io/%s/pluglms-postgres:16-alpine\n' "$DEFAULT_GHCR_OWNER"
    printf 'POSTGRES_USER=pluglms\n'
    printf 'POSTGRES_PASSWORD=%s\n' "$(random_alnum 28)"
    printf 'POSTGRES_DB=pluglms\n'
    printf 'APP_PORT=8080\n'
    printf 'APP_BIND=0.0.0.0\n'
  } > "$ENV_FILE"
  # keep the secrets and the settings of the old deployment
  while IFS= read -r line; do
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      ""|\#*) continue ;;
    esac
    case "$key" in
      NODE_ENV|IMAGE_TAG|GHCR_OWNER|POSTGRES_*|APP_*|DATABASE_URL|DATABASE_URL_CONTAINER) continue ;;
    esac
    env_set "$key" "$(printf '%s' "$value" | sed "s/^'//; s/'$//")"
  done < <(grep -v '^[[:space:]]*#' "$legacy" | grep -v '^[[:space:]]*$')
  if [ -n "$legacy_url" ]; then
    env_set LEGACY_DATABASE_URL "$legacy_url"
  fi
  chmod 600 "$ENV_FILE"
  ok "The old configuration was migrated to ${ENV_FILE}"
}

ensure_database_url() {
  # the application always talks to the database service, never to a host port
  local user pass db expected current
  user="$(env_get POSTGRES_USER)"
  pass="$(env_get POSTGRES_PASSWORD)"
  db="$(env_get POSTGRES_DB)"
  expected="postgresql://${user}:$(url_encode "$pass")@db:5432/${db}?schema=public"
  current="$(env_get DATABASE_URL)"
  if [ "$current" != "$expected" ]; then
    env_set DATABASE_URL "$expected"
  fi
}

ensure_encrypted_admin_password() {
  # encrypt a freshly generated password and store only the encrypted payload
  local plain encrypted
  plain="${SUPER_ADMIN_PLAIN_PASSWORD:-}"
  [ -n "$plain" ] || return 0
  env_set NEW_SUPER_ADMIN_PASSWORD "$plain"
  encrypted="$(compose run --rm -T migrate node scripts/rotate-super-admin-password.js --encrypt-only 2>/dev/null | sed -n 's/^ENCRYPTED=//p' | tail -n 1)"
  env_unset NEW_SUPER_ADMIN_PASSWORD
  [ -n "$encrypted" ] || return 1
  env_set SUPER_ADMIN_PASSWORD_ENCRYPTED "$encrypted"
  env_unset SUPER_ADMIN_PASSWORD
  return 0
}

legacy_env_file() {
  # the previous installer kept the .env next to the project files and always
  # addressed a PostgreSQL that ran on the host
  local script_dir candidate
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  for candidate in "${script_dir}/.env" "/opt/pluglms/.env.old"; do
    if [ -f "$candidate" ] &&
       grep -q '^DATABASE_URL=' "$candidate" &&
       ! grep -q '^POSTGRES_IMAGE=' "$candidate"; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

# ── importing a legacy host database ────────────────────────────────────────
import_from_url() {
  # import_from_url <database url> ; dumps the source and loads it into the container database
  local url="$1" scheme rest user pass host hostport port db file
  scheme="${url%%://*}"
  rest="${url#*://}"
  rest="${rest%%\?*}"
  user="$(printf '%s' "$rest" | cut -d: -f1)"
  pass="$(printf '%s' "$rest" | cut -d: -f2 | cut -d@ -f1)"
  hostport="$(printf '%s' "$rest" | sed 's|.*@||')"
  host="$(printf '%s' "$hostport" | cut -d: -f1)"
  port="$(printf '%s' "$hostport" | cut -s -d: -f2)"
  db="$(printf '%s' "$rest" | sed 's|.*/||')"
  [ -n "$port" ] || port=5432
  user="$(url_decode "$user")"
  pass="$(url_decode "$pass")"
  [ -n "$host" ] && [ -n "$db" ] || die "The source database URL could not be parsed."

  ensure_state_dirs
  file="${BACKUP_DIR}/$(date -u +%Y%m%dT%H%M%SZ)-import.sql"
  info "Dumping the source database ${host}:${port}/${db}"
  if ! docker run --rm --network host -e PGPASSWORD="$pass" "$(db_image)" \
      pg_dump -h "$host" -p "$port" -U "$user" -d "$db" \
      --clean --if-exists --no-owner --no-privileges > "$file"; then
    die "The source database could not be dumped; the target database was not changed."
  fi
  info "Loading the dump into the container database"
  db_restore "$file" || die "The dump could not be loaded; the target database may be incomplete."
  gzip -f "$file" 2>/dev/null || true
  ok "The legacy data is now in the container database"
}

# ── health ──────────────────────────────────────────────────────────────────
app_health() {
  local port
  port="$(env_get APP_PORT)"
  curl -fsS --connect-timeout 3 "http://127.0.0.1:${port}${HEALTH_PATH}" >/dev/null 2>&1
}

wait_for_app() {
  local i=0 port
  port="$(env_get APP_PORT)"
  while [ $i -lt "$HEALTH_ATTEMPTS" ]; do
    if app_health; then
      return 0
    fi
    i=$((i + 1)); sleep "$HEALTH_INTERVAL"
  done
  return 1
}

print_summary() {
  local port origin
  port="$(env_get APP_PORT)"
  origin="$(env_get APP_ORIGIN)"
  printf '\n%sPlugLMS is running%s\n' "$C_GREEN" "$C_RESET"
  note "URL:          ${origin}"
  note "Local check:  http://127.0.0.1:${port}${HEALTH_PATH}"
  note "Release:      $(env_get IMAGE_TAG)"
  note "State:        ${STATE_DIR}"
  case "$origin" in
    *localhost*|127.0.0.1*)
      note "Next step:    set APP_ORIGIN in ${ENV_FILE} to your domain (https://lms.example.com)"
      note "             and then run: bash ${INSTALLER_COPY} update --yes"
      ;;
  esac
  if [ -n "${SUPER_ADMIN_PLAIN_PASSWORD:-}" ]; then
    note "Admin user:   $(env_get SUPER_ADMIN_USERNAME)"
    note "Admin pass:   ${SUPER_ADMIN_PLAIN_PASSWORD}   (store it now; it is not shown again)"
  fi
  printf '\n'
}

# ── install ─────────────────────────────────────────────────────────────────
cmd_install() {
  require_root install
  local tag="${TARGET_TAG:-$DEFAULT_TAG}" legacy legacy_url
  info "Installing PlugLMS ${tag}"
  ensure_docker
  ensure_compose
  ensure_state_dirs
  if [ ! -f "$ENV_FILE" ]; then
    legacy="$(legacy_env_file || true)"
    if [ -n "$legacy" ]; then
      cp "$legacy" "${STATE_DIR}/.env.old" 2>/dev/null || true
      chmod 600 "${STATE_DIR}/.env.old" 2>/dev/null || true
      migrate_legacy_env "$legacy" "$tag"
    else
      write_fresh_env "$tag"
    fi
  else
    env_set IMAGE_TAG "$tag"
  fi
  ensure_database_url
  fetch_compose_file "$tag" || die "The stack definition for ${tag} could not be downloaded."
  pull_images "$tag"

  info "Starting the database"
  compose up -d db
  wait_for_db || die "The database container did not become ready."

  legacy_url="$(env_get LEGACY_DATABASE_URL)"
  if [ -n "$legacy_url" ]; then
    info "A legacy database was found in the old configuration"
    if confirm "Import the legacy database into the container now?"; then
      import_from_url "$legacy_url"
    fi
  fi

  if [ -n "${SUPER_ADMIN_PLAIN_PASSWORD:-}" ]; then
    ensure_encrypted_admin_password || warn "The super-admin password could not be encrypted; the seed may ask for it."
  fi

  info "Applying the migrations and starting the application"
  compose up -d
  if ! wait_for_app; then
    err "The application did not become healthy"
    compose logs --tail 60 app || true
    die "The installation failed. The logs above show the reason."
  fi
  cp "${BASH_SOURCE[0]}" "$INSTALLER_COPY" 2>/dev/null || true
  chmod 0755 "$INSTALLER_COPY" 2>/dev/null || true
  ok "PlugLMS ${tag} is installed and healthy"
  print_summary
}

# ── update ──────────────────────────────────────────────────────────────────
self_update_files() {
  # downloads the installer and the stack definition of a tag into the state dir
  local tag="$1" tmp_script tmp_compose
  if [ "$SKIP_SELF_UPDATE" -eq 1 ]; then
    warn "The self-update is disabled (PLUGLMS_SKIP_SELF_UPDATE=1); the local installer and stack definition are kept"
    return 0
  fi
  tmp_script="$(mktemp)"
  tmp_compose="$(mktemp)"
  if fetch_release_file "deploy/install.sh" "$tmp_script" "$tag" &&
     fetch_release_file "deploy/compose.yml" "$tmp_compose" "$tag"; then
    install -m 0755 "$tmp_script" "$INSTALLER_COPY"
    install -m 0644 "$tmp_compose" "$COMPOSE_FILE"
    rm -f "$tmp_script" "$tmp_compose"
    ok "The installer and the stack definition of ${tag} are in place"
    return 0
  fi
  rm -f "$tmp_script" "$tmp_compose"
  warn "The files of ${tag} could not be downloaded; the current ones are kept"
  return 1
}

auto_rollback() {
  # auto_rollback <previous tag> ; restores the database and the previous images
  local previous="$1"
  warn "Rolling back to ${previous}"
  env_set IMAGE_TAG "$previous"
  fetch_compose_file "$previous" || warn "The stack definition of ${previous} could not be downloaded"
  pull_image "$(app_image "$previous")" || warn "The application image of ${previous} could not be pulled"
  pull_image "$(tools_image "$previous")" || warn "The tools image of ${previous} could not be pulled"
  if [ -n "${BACKUP_FILE:-}" ] && [ -f "${BACKUP_FILE}" ]; then
    info "Restoring the database backup"
    db_restore "${BACKUP_FILE}" || warn "The database backup could not be restored automatically"
  fi
  compose up -d --force-recreate || true
  if wait_for_app; then
    ok "The deployment is back on ${previous}"
  else
    warn "The application is still not healthy after the rollback; check 'logs'"
  fi
}

show_release_notes() {
  local tag="$1" notes
  notes="$(release_notes "$tag" || true)"
  printf '\n%sWhat is new in %s%s\n' "$C_BLUE" "$tag" "$C_RESET"
  if [ -n "$notes" ]; then
    printf '%s\n' "$notes"
  else
    note "The release notes are not available offline; see:"
    note "https://github.com/${RELEASE_REPO}/releases/tag/$(release_ref "$tag")"
  fi
  printf '\n'
}

cmd_update() {
  require_root update
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet. Run: bash deploy/install.sh install"
  local current new
  current="$(env_get IMAGE_TAG)"
  new="${TARGET_TAG:-}"
  if [ -z "$new" ]; then
    new="$(latest_release_tag || true)"
  fi
  [ -n "$new" ] || new="$DEFAULT_TAG"
  if [ "$new" = "$current" ]; then
    info "The deployment already runs ${current}; it will be recreated anyway"
  fi
  confirm "Update PlugLMS from ${current} to ${new}?" || { info "Nothing was changed"; return 0; }

  ensure_docker
  ensure_compose
  info "Preparing the database"
  compose up -d db || die "The database container could not be started."
  wait_for_db || die "The database container did not become ready."

  new_backup "pre-update-${current}-to-${new}"
  write_rollback_manifest "$current" "$new" "$BACKUP_FILE"

  self_update_files "$new"
  env_set IMAGE_TAG "$new"
  ensure_database_url
  pull_images "$new"

  info "Applying the new release"
  compose up -d --force-recreate
  if wait_for_app; then
    ok "PlugLMS was updated to ${new}"
    show_release_notes "$new"
    print_summary
    return 0
  fi
  err "The new release did not become healthy"
  compose logs --tail 60 app || true
  auto_rollback "$current"
  die "The update failed; the previous release ${current} was restored."
}

# ── rollback ────────────────────────────────────────────────────────────────
cmd_rollback() {
  require_root rollback
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet."
  local current target manifest from backup applied target_migrations missing=0 m
  current="$(env_get IMAGE_TAG)"
  manifest="${BACKUP_DIR}/rollback-${current}.manifest"
  from="$(read_manifest_value "$manifest" from_tag || true)"
  backup="$(read_manifest_value "$manifest" backup || true)"
  target="${TARGET_TAG:-$from}"
  [ -n "$target" ] || die "No previous release is known; pass --tag <version>."
  confirm "Roll PlugLMS back from ${current} to ${target}?" || { info "Nothing was changed"; return 0; }

  compose up -d db || die "The database container could not be started."
  wait_for_db || die "The database container did not become ready."

  new_backup "pre-rollback-${current}-to-${target}"

  applied="$(applied_migrations)"
  target_migrations="$(image_migrations "$target")"
  for m in $applied; do
    printf '%s\n' "$target_migrations" | grep -qx "$m" || missing=1
  done
  if [ "$missing" -eq 1 ]; then
    info "The database contains migrations that ${target} does not know; the backup is restored"
    if [ -n "$backup" ] && [ -f "$backup" ]; then
      db_restore "$backup" || die "The backup could not be restored."
    else
      die "The matching backup is missing; restore it manually with: bash deploy/install.sh restore --file <file>"
    fi
  else
    info "The schema of ${target} is compatible with the current database"
  fi

  env_set IMAGE_TAG "$target"
  fetch_compose_file "$target" || die "The stack definition of ${target} could not be downloaded."
  pull_images "$target"
  compose up -d --force-recreate
  if wait_for_app; then
    ok "PlugLMS was rolled back to ${target}"
    print_summary
    return 0
  fi
  compose logs --tail 60 app || true
  die "The rollback did not become healthy; check 'logs'."
}

# ── backup / restore / import ───────────────────────────────────────────────
cmd_backup() {
  require_root backup
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet."
  compose up -d db >/dev/null 2>&1 || true
  wait_for_db || die "The database container is not ready."
  new_backup "manual"
  printf '%s\n' "$BACKUP_FILE"
}

cmd_restore() {
  require_root restore
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet."
  local file
  if [ -z "$RESTORE_FILE" ]; then
    printf 'Available backups:\n'
    list_backups | sed 's|.*/|  |'
    printf '\n'
    read -r -p "Backup file (name or path): " RESTORE_FILE
    [ -n "$RESTORE_FILE" ] || die "No backup was selected."
  fi
  file="$(resolve_backup_file "$RESTORE_FILE" || true)"
  [ -n "$file" ] || die "The backup file was not found: ${RESTORE_FILE}"
  compose up -d db >/dev/null 2>&1 || true
  wait_for_db || die "The database container is not ready."
  new_backup "pre-restore"
  confirm "Restore ${file} into the database?" || { info "Nothing was changed"; return 0; }
  db_restore "$file" || die "The restore failed."
  ok "The database was restored from ${file}"
}

cmd_import_db() {
  require_root import-db
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet."
  local source="${IMPORT_SOURCE:-$(env_get LEGACY_DATABASE_URL)}"
  [ -n "$source" ] || die "No source database URL was given. Use --from-url <url>."
  compose up -d db >/dev/null 2>&1 || true
  wait_for_db || die "The database container is not ready."
  new_backup "pre-import"
  confirm "Import ${source} into the container database?" || { info "Nothing was changed"; return 0; }
  import_from_url "$source"
}

# ── status / logs / doctor ──────────────────────────────────────────────────
cmd_status() {
  if [ ! -f "$ENV_FILE" ]; then
    warn "PlugLMS is not installed (no ${ENV_FILE})."
    return 0
  fi
  printf '%sPlugLMS status%s\n' "$C_BLUE" "$C_RESET"
  note "Release:      $(env_get IMAGE_TAG)"
  note "State:        ${STATE_DIR}"
  note "URL:          $(env_get APP_ORIGIN)"
  note "Database:     service 'db' (PostgreSQL 16, volume pluglms_pgdata)"
  if app_health; then
    note "Health:       ok"
  else
    note "Health:       not reachable"
  fi
  printf '\n'
  compose ps 2>/dev/null || true
  printf '\nBackups:\n'
  if list_backups | grep -q .; then
    list_backups | sed 's|.*/|  |'
  else
    note "  none"
  fi
}

cmd_logs() {
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet."
  local follow=""
  [ -t 0 ] && follow="-f"
  if [ -n "$SERVICE_FILTER" ]; then
    compose logs --tail 200 $follow "$SERVICE_FILTER"
  else
    compose logs --tail 200 $follow
  fi
}

check() {
  # check <label> <0|1> <message>
  if [ "$2" -eq 0 ]; then
    printf '  %sPASS%s  %s\n' "$C_GREEN" "$C_RESET" "$1"
  else
    printf '  %sFAIL%s  %s: %s\n' "$C_RED" "$C_RESET" "$1" "$3"
  fi
}

cmd_doctor() {
  printf '%sPlugLMS doctor%s\n' "$C_BLUE" "$C_RESET"
  printf '\nHost:\n'
  if [ "$(id -u)" -eq 0 ]; then check "root privileges" 0 ""; else check "root privileges" 1 "run with sudo"; fi
  if have docker; then check "docker binary" 0 ""; else check "docker binary" 1 "not installed"; fi
  if docker_daemon_running; then check "docker daemon" 0 ""; else check "docker daemon" 1 "not running"; fi
  if docker compose version >/dev/null 2>&1 || have docker-compose; then check "docker compose" 0 ""; else check "docker compose" 1 "not installed"; fi
  local free_gb
  free_gb="$(df -BG --output=avail /var/lib/docker 2>/dev/null | tail -n 1 | tr -dc '0-9')"
  if [ -n "${free_gb:-}" ] && [ "$free_gb" -ge 2 ]; then check "free disk space" 0 ""; else check "free disk space" 1 "less than 2 GB available"; fi
  if curl -fsS --connect-timeout 10 -o /dev/null https://ghcr.io/v2/ 2>/dev/null; then
    check "ghcr.io reachable" 0 ""
  else
    check "ghcr.io reachable" 1 "the images cannot be pulled"
  fi

  printf '\nDeployment:\n'
  if [ -f "$ENV_FILE" ]; then check "configuration" 0 "$ENV_FILE"; else check "configuration" 1 "${ENV_FILE} is missing"; fi
  if [ -f "$COMPOSE_FILE" ]; then check "stack definition" 0 ""; else check "stack definition" 1 "${COMPOSE_FILE} is missing"; fi
  local key
  for key in DATABASE_URL SETTINGS_ENCRYPTION_KEY OTP_PEPPER POSTGRES_PASSWORD; do
    if env_exists "$key"; then check "$key" 0 ""; else check "$key" 1 "missing in ${ENV_FILE}"; fi
  done
  if [ -f "$ENV_FILE" ] && [ -f "$COMPOSE_FILE" ]; then
    if compose ps --status running 2>/dev/null | grep -q db; then check "database container" 0 ""; else check "database container" 1 "not running"; fi
    if app_health; then check "application health" 0 ""; else check "application health" 1 "the health endpoint does not answer"; fi
  fi
  printf '\n'
}

# ── uninstall ───────────────────────────────────────────────────────────────
cmd_uninstall() {
  require_root uninstall
  [ -f "$ENV_FILE" ] || die "PlugLMS is not installed yet."
  if [ "$PURGE" -eq 1 ]; then
    confirm "Remove PlugLMS, its containers and the database volume?" || { info "Nothing was changed"; return 0; }
    compose down -v --remove-orphans || true
    rm -rf "$STATE_DIR"
    ok "PlugLMS and its data were removed"
  else
    confirm "Stop and remove the PlugLMS containers (the database volume is kept)?" || { info "Nothing was changed"; return 0; }
    compose down --remove-orphans || true
    ok "The containers were removed; the data in ${STATE_DIR} is kept"
  fi
}

# ── menu ────────────────────────────────────────────────────────────────────
menu_loop() {
  local choice
  while true; do
    printf '\n%sPlugLMS%s\n' "$C_BLUE" "$C_RESET"
    printf '  1) Install / repair\n'
    printf '  2) Update to the latest release\n'
    printf '  3) Roll back to the previous release\n'
    printf '  4) Back up the database\n'
    printf '  5) Restore a database backup\n'
    printf '  6) Show the status\n'
    printf '  7) Show the logs\n'
    printf '  8) Run the doctor\n'
    printf '  9) Uninstall\n'
    printf '  0) Quit\n\n'
    read -r -p "Choice: " choice || break
    case "$choice" in
      1) cmd_install ;;
      2) cmd_update ;;
      3) cmd_rollback ;;
      4) cmd_backup ;;
      5) cmd_restore ;;
      6) cmd_status ;;
      7) cmd_logs ;;
      8) cmd_doctor ;;
      9) cmd_uninstall ;;
      0|"") break ;;
      *) warn "Unknown choice: ${choice}" ;;
    esac
  done
}

# ── usage ───────────────────────────────────────────────────────────────────
usage() {
  cat <<EOF
PlugLMS server installer v${INSTALLER_VERSION}

Usage:
  bash deploy/install.sh <command> [options]

Commands:
  install              install PlugLMS on this server
  update               update to a new release (backup, migrate, verify, auto rollback)
  rollback             go back to the previous release (schema aware)
  backup               write a database dump
  restore              restore a database dump
  import-db            import a legacy host database into the container database
  status               show what is running
  logs                 show the container logs
  doctor               diagnose the host and the deployment
  uninstall            stop and remove the containers (--purge also removes the data)
  menu                 interactive menu (the default on a terminal)

Options:
  --tag <version>      the release to install or to update to (for example 0.2.0-alpha.21)
  --service <name>     the service to show the logs of (app, db, migrate)
  --file <path>        the backup file to restore
  --from-url <url>     the source database URL for import-db
  --purge              with uninstall: remove the database volume and the state directory
  -y, --yes            do not ask for a confirmation
  -h, --help           show this help
  -v, --version        show the installer version

Examples:
  sudo bash deploy/install.sh install --tag 0.2.0-alpha.21
  sudo bash deploy/install.sh update --yes
  sudo bash deploy/install.sh rollback
  sudo bash deploy/install.sh status
EOF
}

# ── argument parsing ────────────────────────────────────────────────────────
main() {
  local command=""
  while [ $# -gt 0 ]; do
    case "$1" in
      -y|--yes) ASSUME_YES=1 ;;
      --tag|--image-tag|--version-tag) [ $# -ge 2 ] || die "$1 needs a value."; TARGET_TAG="$2"; shift ;;
      --service) [ $# -ge 2 ] || die "$1 needs a value."; SERVICE_FILTER="$2"; shift ;;
      --file) [ $# -ge 2 ] || die "$1 needs a value."; RESTORE_FILE="$2"; shift ;;
      --from-url) [ $# -ge 2 ] || die "$1 needs a value."; IMPORT_SOURCE="$2"; shift ;;
      --purge) PURGE=1 ;;
      --status) command="status" ;;
      --upgrade|--update) command="update" ;;
      --menu) command="menu" ;;
      -h|--help) usage; exit 0 ;;
      -v|--version) printf 'PlugLMS installer v%s\n' "$INSTALLER_VERSION"; exit 0 ;;
      -*) die "Unknown option: $1 (use --help)" ;;
      *) command="$1" ;;
    esac
    shift
  done

  if [ -z "$command" ]; then
    if [ -t 0 ]; then menu_loop; else usage; exit 1; fi
  fi

  case "$command" in
    install) cmd_install ;;
    update|upgrade) cmd_update ;;
    rollback) cmd_rollback ;;
    backup) cmd_backup ;;
    restore) cmd_restore ;;
    import-db) cmd_import_db ;;
    status) cmd_status ;;
    logs) cmd_logs ;;
    doctor) cmd_doctor ;;
    uninstall) cmd_uninstall ;;
    menu) menu_loop ;;
    *) usage; die "Unknown command: ${command}" ;;
  esac
}

# The installer can be sourced by the test harness without running a command.
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  main "$@"
fi
