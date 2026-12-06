#!/usr/bin/env bash
# =============================================================================
#  PlugLMS - server installation and upgrade bundle
#
#  One command prepares a Debian/Ubuntu host for PlugLMS:
#    * Docker Engine + the Compose plugin (official Docker repository)
#    * the container stack: PostgreSQL (named volume) + the Next.js app
#    * schema, seed and initial super-admin: the container runs
#      `prisma migrate deploy`, the idempotent seed and `next start`
#
#  Usage:
#    sudo bash deploy/install.sh              install (first run)
#    sudo bash deploy/install.sh              upgrade (later runs)
#    sudo bash deploy/install.sh --status     what is running right now
#    sudo bash deploy/install.sh --image-tag  pin a release tag
#    sudo bash deploy/install.sh --help       this message
#
#  The script is non-destructive: an existing .env is reused and only missing
#  keys are added, so an upgrade never rotates live secrets.
# =============================================================================

set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR" || exit 1

ENV_FILE=".env"
HEALTH_PATH="/api/health"
HEALTH_TIMEOUT_SECONDS=240
HEALTH_POLL_SECONDS=5
DEFAULT_IMAGE="ghcr.io/MASolutionExpert/pluglms"
DEFAULT_TAG="0.2.0-alpha.7"

if [[ -t 1 ]]; then
  C_BLUE=$'\033[1;34m'; C_GREEN=$'\033[1;32m'; C_YELLOW=$'\033[1;33m'
  C_RED=$'\033[1;31m'; C_DIM=$'\033[2m'; C_OFF=$'\033[0m'
else
  C_BLUE=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_DIM=''; C_OFF=''
fi
info()  { printf '%s[PlugLMS]%s %s\n' "$C_BLUE" "$C_OFF" "$*"; }
ok()    { printf '%s[ok]%s %s\n' "$C_GREEN" "$C_OFF" "$*"; }
note()  { printf '%s[note]%s %s\n' "$C_YELLOW" "$C_OFF" "$*"; }
warn()  { printf '%s[warning]%s %s\n' "$C_YELLOW" "$C_OFF" "$*" >&2; }
err()   { printf '%s[error]%s %s\n' "$C_RED" "$C_OFF" "$*" >&2; }
die()   { err "$@"; exit 1; }
step()  { printf '\n%s== %s ==\n' "$C_BLUE" "$*"; }

have() { command -v "$1" >/dev/null 2>&1; }
say()  { printf '%s\n' "$*"; }
require_cmd() { for c in "$@"; do have "$c" || die "required command not found: $c"; done; }
rand_secret() { head -c 40 /dev/urandom | base64 | tr -dc 'A-Za-z0-9._-' | head -c 40; }
rand_hex32() { head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
rand_password() { head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24; }

# ---------------------------------------------------------------------------
# argument handling
# ---------------------------------------------------------------------------
MODE="install"           # install | status
TAG_OVERRIDE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --status)     MODE="status"; shift ;;
    --image-tag)  [[ $# -ge 2 ]] || die "--image-tag needs a value"; TAG_OVERRIDE="$2"; shift 2 ;;
    --help|-h)    sed -n '5,20p' "$0" | sed 's/^# \{0,3\}//' | sed '/^$/d'; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

if [[ -n "${TAG_OVERRIDE}" ]]; then
  printf '%s\n' "${TAG_OVERRIDE}" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]*$' \
    || die "invalid image tag '${TAG_OVERRIDE}'"
fi

# ---------------------------------------------------------------------------
# host detection
# ---------------------------------------------------------------------------
PKG_MANAGER="none"   # apt | dnf | yum | apk
ARCH_ARCH="unknown"

detect_host() {
  step "Detecting the host"
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    OS_ID="${ID:-unknown}"
    OS_LIKE="${ID_LIKE:-}"
    OS_VERSION="${VERSION_ID:-}"
    if [[ -n "${OS_VERSION}" ]]; then
      say "detected ${PRETTY_NAME:-${OS_ID}} ${OS_VERSION}"
    else
      say "detected ${PRETTY_NAME:-${OS_ID}}"
    fi
  else
    OS_ID="unknown"; OS_VERSION=""
    note "could not read /etc/os-release; assuming a Debian-family host."
  fi
  case " ${OS_ID} ${OS_LIKE} " in
    *" ubuntu "*|*" debian "*) PKG_MANAGER="apt" ;;
    *" rhel "*|*" fedora "*|*" centos "*) PKG_MANAGER="dnf" ;;
    *) ;;
  esac
  if have apt-get; then PKG_MANAGER="apt"
  elif have dnf; then PKG_MANAGER="dnf"
  elif have yum; then PKG_MANAGER="yum"
  elif have apk; then PKG_MANAGER="apk"
  fi
  ARCH_ARCH="$(uname -m 2>/dev/null || echo unknown)"
  case "${ARCH_ARCH}" in
    x86_64|amd64)  ARCH_ARCH="amd64" ;;
    aarch64|arm64) ARCH_ARCH="arm64" ;;
    armv7l)        ARCH_ARCH="armhf" ;;
  esac
  :
}

# ---------------------------------------------------------------------------
# host helpers
# ---------------------------------------------------------------------------
pkg_install() {
  case "${PKG_MANAGER}" in
    apt) export DEBIAN_FRONTEND=noninteractive; apt-get update -qq || warn "apt-get update failed; continuing"; apt-get install -y --no-install-recommends "$@" ;;
    dnf) dnf install -y "$@" ;;
    yum) yum install -y "$@" ;;
    apk) apk add --no-cache "$@" ;;
    *)   warn "no supported package manager; install the packages manually"; return 1 ;;
  esac
}

curl_() {
  if have curl; then
    curl -fsSL --retry 2 --connect-timeout 15 "$@"
  else
    return 127
  fi
}

# ---------------------------------------------------------------------------
# prerequisites
# ---------------------------------------------------------------------------
preflight() {
  step "Checking prerequisites"
  require_cmd bash env sh head tr base64 od sed grep awk date mktemp curl || true
  if ! have curl && ! have wget; then
    die "no HTTP client (curl or wget) is available on this host."
  fi
  if ! have jq; then
    note "jq is not installed; the script will parse minimal JSON with grep/sed."
  fi
  if ! have docker && ! have docker-compose; then
    note "Docker is not installed yet; it will be installed below."
  fi
}

# ---------------------------------------------------------------------------
# docker installation
# ---------------------------------------------------------------------------
docker_daemon_ok() { docker info >/dev/null 2>&1; }

install_docker() {
  if docker_daemon_ok; then
    ok "Docker Engine $(docker version --format '{{.Server.Version}}' 2>/dev/null) is available."
    return 0
  fi
  step "Installing Docker Engine"
  if [[ "${PKG_MANAGER}" != "apt" ]]; then
    die "automatic Docker installation is only provided on apt-based hosts; install Docker manually (see https://docs.docker.com/engine/install/) and run this script again."
  fi
  pkg_install ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl_ https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  local distro_arch deb_codename
  distro_arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
  deb_codename="${VERSION_CODENAME:-stable}"
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "${distro_arch}" "${OS_ID:-ubuntu}" "${deb_codename}" > /etc/apt/sources.list.d/docker.list
  apt-get update -qq || warn "apt-get update failed; continuing"
  pkg_install docker-ce docker-ce-cli containerd.io
  if have systemctl; then systemctl enable --now docker 2>/dev/null || true; fi
  sleep 2
  if ! docker info >/dev/null 2>&1; then
    err "the Docker daemon did not start; check 'journalctl -u docker' and re-run the script."
  fi
}

# ---------------------------------------------------------------------------
# .env handling
# ---------------------------------------------------------------------------
env_get() {
  local key="$1" line=""
  if [[ -f "${ENV_FILE}" ]]; then
    line=$(grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | tail -n 1 || true)
    line=${line#*=}
  fi
  printf '%s' "${line}"
}

env_set() {
  local key="$1" val="$2" tmp
  tmp="$(mktemp)"
  if [[ -f "${ENV_FILE}" ]]; then
    grep -vE "^${key}=" "${ENV_FILE}" > "${tmp}" || true
  fi
  printf '%s=%s\n' "${key}" "${val}" >> "${tmp}"
  cat "${tmp}" > "${ENV_FILE}"
  rm -f "${tmp}"
  chmod 600 "${ENV_FILE}" 2>/dev/null || true
}

detect_compose() {
  if docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD="docker compose"
    return 0
  fi
  if command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD="docker-compose"
    return 0
  fi
  return 1
}

compose() {
  # shellcheck disable=SC2086
  case "${COMPOSE_CMD}" in
    "docker compose") docker compose "$@" ;;
    docker-compose)   docker-compose "$@" ;;
    *) die "Docker Compose is not available" ;;
  esac
}

# ---------------------------------------------------------------------------
# environment file
# ---------------------------------------------------------------------------
write_fresh_env() {
  local pg_pass enc_key admin_pass app_port tag
  pg_pass="$(rand_password)"
  enc_key="$(rand_hex32)"
  admin_pass="$(rand_password)"
  app_port="${APP_PORT_DEFAULT:-8080}"
  tag="${TAG_OVERRIDE:-${DEFAULT_TAG}}"
  umask 077
  {
    printf '# Generated by deploy/install.sh on %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '# Edit values here; re-running the installer keeps this file intact.\n\n'
    printf 'NODE_ENV=production\n'
    printf 'APP_PORT=%s\n' "${app_port}"
    printf 'APP_ORIGIN=\n\n'
    printf '# PostgreSQL\n'
    printf 'POSTGRES_USER=pluglms\n'
    printf 'POSTGRES_PASSWORD=%s\n' "${pg_pass}"
    printf 'POSTGRES_DB=pluglms\n'
    printf 'DATABASE_URL=postgresql://pluglms:%s@db:5432/pluglms?schema=public\n\n' "${pg_pass}"
    printf '# JWT and settings encryption\n'
    printf 'JWT_ACCESS_SECRET=%s\n' "$(rand_secret)"
    printf 'JWT_REFRESH_SECRET=%s\n' "$(rand_secret)"
    printf 'SETTINGS_ENCRYPTION_KEY=%s\n\n' "${enc_key}"
    printf '# Initial super-admin (consumed by the first seed run only)\n'
    printf 'SUPER_ADMIN_USERNAME=superadmin\n'
    printf 'SUPER_ADMIN_PASSWORD=%s\n' "${admin_pass}"
    printf 'SUPER_ADMIN_PHONE=\n\n'
    printf '# SMS (can be re-configured later from the super-admin panel)\n'
    printf 'SMS_PROVIDER=console\n'
    printf 'KAVENEGAR_API_KEY=\n'
    printf 'KAVENEGAR_SENDER=\n\n'
    printf '# PlugNmeet (can be re-configured later from the super-admin panel)\n'
    printf 'PLUGNMEET_BASE_URL=\n'
    printf 'PLUGNMEET_API_KEY=\n'
    printf 'PLUGNMEET_API_SECRET=\n\n'
    printf '# Housekeeping\n'
    printf 'MAINTENANCE_INTERVAL_HOURS=6\n'
    printf 'MAINTENANCE_ENABLED=true\n\n'
    printf '# Container image\n'
    printf 'IMAGE_TAG=%s\n' "${tag}"
    printf 'GHCR_OWNER=MASolutionExpert\n'
  } > "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  umask 022
  ok "created ${ENV_FILE} with random secrets"
}

ensure_env() {
  step "Preparing the environment"
  if [[ -f "${ENV_FILE}" ]]; then
    ok "keeping the existing ${ENV_FILE}"
    chmod 600 "${ENV_FILE}" 2>/dev/null || true
  else
    write_fresh_env
  fi
  [[ -n "${TAG_OVERRIDE}" ]] && env_set IMAGE_TAG "${TAG_OVERRIDE}"
  if [[ -z "$(env_get IMAGE_TAG)" ]]; then
    env_set IMAGE_TAG "${DEFAULT_TAG}"
  fi
  if [[ -z "$(env_get GHCR_OWNER)" ]]; then
    env_set GHCR_OWNER "MASolutionExpert"
  fi
  missing=0
  for key in DATABASE_URL JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY SUPER_ADMIN_PASSWORD; do
    if [[ -z "$(env_get "${key}")" ]]; then
      err "missing or empty in ${ENV_FILE}: ${key}"
      missing=1
    fi
  done
  [[ "${missing}" == "0" ]] || die "fill the reported keys in ${ENV_FILE} and run the installer again"
  APP_PORT="$(env_get APP_PORT)"
  [[ -n "${APP_PORT}" ]] || { APP_PORT="8080"; env_set APP_PORT "${APP_PORT}"; }
  IMAGE_TAG="$(env_get IMAGE_TAG)"
  GHCR_OWNER="$(env_get GHCR_OWNER)"
}

# ---------------------------------------------------------------------------
# docker compose plugin
# ---------------------------------------------------------------------------
ensure_compose() {
  step "Preparing Docker Compose"
  if docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD="docker compose"
    ok "Docker Compose v2 is available"
    return 0
  fi
  if command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD="docker-compose"
    note "using the standalone docker-compose binary"
    return 0
  fi
  note "installing the Compose v2 plugin"
  if ! docker info >/dev/null 2>&1; then
    err "the Docker daemon is not running; start it and run this script again"
    exit 1
  fi
  pkg_install docker-compose-plugin || true
  if docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD="docker compose"
    ok "Docker Compose v2 is available"
    return 0
  fi
  die "Docker Compose is still missing; install docker-compose-plugin and run this script again"
}

# ---------------------------------------------------------------------------
# stack lifecycle
# ---------------------------------------------------------------------------
app_container_id() {
  docker ps --filter "label=com.docker.compose.project=pluglms" \
            --filter "label=com.docker.compose.service=app" \
            --format '{{.ID}}' | head -n 1
}

fetch_image() {
  step "Pulling the release image"
  local repo="ghcr.io/${GHCR_OWNER}/pluglms"
  info "image: ${repo}:${IMAGE_TAG}"
  if docker pull "${repo}:${IMAGE_TAG}"; then
    ok "pulled ${repo}:${IMAGE_TAG}"
    return 0
  fi
  err "could not pull ${repo}:${IMAGE_TAG}"
  note "check that the release tag exists and that the host can reach ghcr.io"
  return 1
}

start_stack() {
  step "Starting the stack"
  COMPOSE_PROJECT_NAME=pluglms compose up -d
  ok "containers are starting"
}

wait_for_health() {
  local url="http://127.0.0.1:${APP_PORT}${HEALTH_PATH}" deadline now status cid
  deadline=$(( $(date +%s) + HEALTH_TIMEOUT_SECONDS ))
  info "waiting for the app to become healthy (up to ${HEALTH_TIMEOUT_SECONDS}s)"
  while :; do
    now="$(date +%s)"
    if [[ "${now}" -ge "${deadline}" ]]; then
      err "the app did not become healthy within ${HEALTH_TIMEOUT_SECONDS}s"
      note "recent container logs:"
      COMPOSE_PROJECT_NAME=pluglms compose logs --tail 40 app || true
      return 1
    fi
    cid="$(app_container_id)"
    if [[ -n "${cid}" ]]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${cid}" 2>/dev/null || echo unknown)"
      if [[ "${status}" == "healthy" ]]; then
        ok "the app is healthy: ${url}"
        return 0
      fi
    fi
    if curl -fsSL "${url}" >/dev/null 2>&1; then
      ok "the app is healthy: ${url}"
      return 0
    fi
    sleep "${HEALTH_POLL_SECONDS}"
  done
}

# ---------------------------------------------------------------------------
# status and summary
# ---------------------------------------------------------------------------
show_status() {
  step "PlugLMS status"
  if ! detect_compose; then
    err "Docker Compose is not available on this host"
    return 1
  fi
  COMPOSE_PROJECT_NAME=pluglms compose ps || true
  local tag port admin
  tag="$(env_get IMAGE_TAG)"
  port="$(env_get APP_PORT)"
  admin="$(env_get SUPER_ADMIN_USERNAME)"
  info "configured image tag: ${tag:-unknown}"
  info "configured app port: ${port:-unknown}"
  info "super-admin username: ${admin:-unknown}"
}

print_summary() {
  local port admin
  port="$(env_get APP_PORT)"
  admin="$(env_get SUPER_ADMIN_USERNAME)"
  printf '\n'
  printf '=================================================================\n'
  printf ' PlugLMS is installed and running\n'
  printf '=================================================================\n'
  printf ' URL:        http://<server-ip>:%s\n' "${port:-8080}"
  printf ' Health:     http://<server-ip>:%s%s\n' "${port:-8080}" "${HEALTH_PATH}"
  printf ' Username:   %s\n' "${admin:-superadmin}"
  printf ' Password:   stored in %s (SUPER_ADMIN_PASSWORD)\n' "${ENV_FILE}"
  printf '\n'
  printf ' Next steps:\n'
  printf '   1. Open the URL and sign in as the super admin.\n'
  printf '   2. Configure SMS and the webinar engine under Settings.\n'
  printf '   3. Point a domain at this host and put it behind HTTPS.\n'
  printf '\n'
  printf ' Re-run this script at any time to upgrade; your .env is kept.\n'
  printf '=================================================================\n'
}

# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
main() {
  if [[ "${MODE}" == "status" ]]; then
    show_status
    return 0
  fi
  if [[ "${EUID}" -ne 0 ]]; then
    err "this script must run as root: sudo bash $0"
    exit 1
  fi
  detect_host
  preflight
  install_docker
  ensure_compose
  ensure_env
  detect_compose || die "Docker Compose is required"
  fetch_image || die "the configured image tag could not be pulled; adjust IMAGE_TAG or --image-tag and try again"
  start_stack || die "the containers could not be started"
  wait_for_health || die "the application did not become healthy"
  print_summary
}

main "$@"
