#!/usr/bin/env bash
# =============================================================================
#  PlugLMS - server installation and upgrade bundle
#
#  One command prepares a Debian/Ubuntu host for PlugLMS:
#    * host packages: ca-certificates, curl, gnupg, jq, openssl, tar, gzip,
#      coreutils, procps, iproute2
#    * Docker Engine + the Compose v2 and buildx plugins (official Docker
#      repository, with get.docker.com as the fallback)
#    * PostgreSQL as a host package: the server is installed with the
#      distribution package manager, started as a host service and the
#      application role/database are created on it
#    * the container stack: the Next.js app, connected to the local
#      PostgreSQL over 127.0.0.1
#    * the release image from GHCR (owner and tag normalized to lowercase,
#      because Docker rejects uppercase repository paths)
#    * schema, seed and initial super-admin: the container runs
#      `prisma migrate deploy`, the idempotent seed and `next start`
#
#  Usage:
#    sudo bash deploy/install.sh              prepare the host, then menu
#    sudo bash deploy/install.sh --status      what is running right now
#    sudo bash deploy/install.sh --menu        open the management menu
#    sudo bash deploy/install.sh --upgrade     pull the image tag and recreate
#    sudo bash deploy/install.sh --upgrade --image-tag 0.3.0-rc.1
#                                               upgrade to a specific tag
#    sudo bash deploy/install.sh --yes        non-interactive (no prompts)
#    sudo bash deploy/install.sh --help        this message
#
#  The host is fully prepared before the menu is drawn: packages, Docker
#  Engine and the Compose plugin are installed (idempotently) first, so the
#  menu is never shown on a host that cannot run the stack yet.
#  With no flags on a terminal the script opens a menu (install, update,
#  status, logs, backup, rollback). The flags above drive it non-interactively.
#  An explicit update always recreates the stack; re-running with no flags keeps
#  the existing .env untouched and never rotates live secrets.
# =============================================================================

set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR" || exit 1

ENV_FILE=".env"
HEALTH_PATH="/api/health"
HEALTH_TIMEOUT_SECONDS=240
HEALTH_POLL_SECONDS=5
DEFAULT_TAG="0.2.0-alpha.12"
# GHCR accepts repository paths in lowercase only, and the release tags are
# published in lowercase; the owner is normalized on every run.
DEFAULT_GHCR_OWNER="masolutionexpert"
INSTALLER_VERSION="1.5.0"
# The database is a host package, not a container: the application connects to
# it over the loopback interface, so no database image is ever pulled.
DB_HOST="127.0.0.1"
DB_PORT="5432"
# 1 when DATABASE_URL points to a PostgreSQL server outside this host; the
# local service is then neither installed nor managed.
DB_EXTERNAL=0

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
lowercase() { printf '%s' "${1,,}"; }


usage() {
  cat <<'USAGE'
PlugLMS - server installation and upgrade bundle

Usage:
  sudo bash deploy/install.sh                 prepare the host, then open the menu
  sudo bash deploy/install.sh --yes           prepare the host and install (no prompts)
  sudo bash deploy/install.sh --menu           open the management menu
  sudo bash deploy/install.sh --upgrade        pull the image tag and recreate
  sudo bash deploy/install.sh --upgrade --image-tag 0.3.0-rc.1
  sudo bash deploy/install.sh --status         what is running right now
  sudo bash deploy/install.sh --help           this message

Before the menu appears the script installs everything the stack needs:
Docker Engine, the Compose v2 plugin, curl, gnupg, jq, openssl, tar and gzip.

The menu offers install, update, status, logs, backup and rollback. An explicit
update always recreates the stack; re-running without flags keeps the existing
.env untouched and never rotates live secrets.
USAGE
}

# ---------------------------------------------------------------------------
# argument handling
# ---------------------------------------------------------------------------
MODE="install"           # install | upgrade | status | menu
TAG_OVERRIDE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --status)     MODE="status"; shift ;;
    --menu)       MODE="menu"; shift ;;
    --upgrade)    MODE="upgrade"; shift ;;
    --yes|-y)     ASSUME_YES=1; shift ;;
    --image-tag)  [[ $# -ge 2 ]] || die "--image-tag needs a value"; TAG_OVERRIDE="$2"; shift 2 ;;
    --help|-h)    usage; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

if [[ -n "${TAG_OVERRIDE}" ]]; then
  printf '%s\n' "${TAG_OVERRIDE}" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]*$' \
    || die "invalid image tag '${TAG_OVERRIDE}'"
fi


# ---------------------------------------------------------------------------
# interactive helpers
# ---------------------------------------------------------------------------
# True when the script may prompt the operator (a TTY is attached and the
# caller did not pass --yes). Every prompt degrades to its default when the
# script runs non-interactively, so the flag-driven path is unchanged.
interactive() {
  [[ "${ASSUME_YES:-0}" != "1" && -t 0 && -t 1 ]]
}

# prompt VAR "Question" "default" -- read a line, keep the default on empty input
prompt() {
  local __var="$1" __q="$2" __def="${3:-}" __reply=""
  if interactive; then
    if [[ -n "${__def}" ]]; then
      printf '%s [%s]: ' "${__q}" "${__def}" >/dev/tty
    else
      printf '%s: ' "${__q}" >/dev/tty
    fi
    if read -r __reply </dev/tty; then
      printf -v "${__var}" '%s' "${__reply}"
      return 0
    fi
  fi
  printf -v "${__var}" '%s' "${__def}"
}

# confirm "Question" [default yes|no] -- returns 0 for yes, 1 for no
confirm() {
  # Separate statements on purpose: with `set -u`, expanding ${__def,,} inside
  # the same `local` statement reads __def before it is assigned and aborts.
  local __q="$1"
  local __def="${2:-yes}"
  local __reply=""
  local __lower
  __lower="${__def,,}"
  if ! interactive; then
    [[ "${__lower}" == "yes" ]]
    return
  fi
  if [[ "${__lower}" == "yes" ]]; then
    printf '%s [Y/n]: ' "${__q}" >/dev/tty
  else
    printf '%s [y/N]: ' "${__q}" >/dev/tty
  fi
  read -r __reply </dev/tty || __reply=""
  __reply="${__reply,}"
  case "${__reply}" in
    y|yes) return 0 ;;
    n|no)  return 1 ;;
    "")    [[ "${__lower}" == "yes" ]] ;;
    *)     return 1 ;;
  esac
}

# prompt_password VAR "Question" -- read a secret without echoing it
prompt_password() {
  local __var="$1" __q="$2" __reply=""
  if interactive; then
    printf '%s: ' "${__q}" >/dev/tty
    read -r -s __reply </dev/tty || __reply=""
    printf '\n' >/dev/tty
    printf -v "${__var}" '%s' "${__reply}"
    return 0
  fi
  printf -v "${__var}" '%s' ""
}

# ---------------------------------------------------------------------------
# host detection
# ---------------------------------------------------------------------------
PKG_MANAGER="none"   # apt | dnf | yum | apk
ARCH_ARCH="unknown"

detect_host() {
  step "Detecting the host"
  OS_ID="unknown"; OS_LIKE=""; OS_VERSION=""; OS_CODENAME=""
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    OS_ID="${ID:-unknown}"
    OS_LIKE="${ID_LIKE:-}"
    OS_VERSION="${VERSION_ID:-}"
    OS_CODENAME="${VERSION_CODENAME:-}"
    if [[ -n "${OS_VERSION}" ]]; then
      say "detected ${PRETTY_NAME:-${OS_ID}} ${OS_VERSION}"
    else
      say "detected ${PRETTY_NAME:-${OS_ID}}"
    fi
  else
    note "could not read /etc/os-release; assuming a Debian-family host."
  fi
  if [[ -z "${OS_CODENAME}" ]] && have lsb_release; then
    OS_CODENAME="$(lsb_release -cs 2>/dev/null || true)"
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
    armv6l)        ARCH_ARCH="armhf" ;;
    i386|i686)     ARCH_ARCH="386" ;;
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
# host bootstrap: everything the stack needs, installed before the menu
# ---------------------------------------------------------------------------
# Each function here is idempotent, so a menu action may call bootstrap_host
# again without reinstalling anything.

docker_daemon_ok() { docker info >/dev/null 2>&1; }

docker_distro() {
  case "${OS_ID:-}:${OS_LIKE:-}" in
    ubuntu:*|*:*ubuntu*) printf 'ubuntu' ;;
    debian:*|*:*debian*) printf 'debian' ;;
    *)                   printf 'ubuntu' ;;
  esac
}

docker_codename() {
  local cn="${OS_CODENAME:-}"
  if [[ -z "${cn}" ]]; then
    case "$(docker_distro):${OS_VERSION:-}" in
      ubuntu:20.04*) cn="focal" ;;
      ubuntu:22.04*) cn="jammy" ;;
      ubuntu:24.04*) cn="noble" ;;
      debian:11*)    cn="bullseye" ;;
      debian:12*)    cn="bookworm" ;;
    esac
  fi
  printf '%s' "${cn}"
}

ensure_base_packages() {
  step "Installing host packages"
  case "${PKG_MANAGER}" in
    apt)
      pkg_install ca-certificates curl gnupg jq openssl tar gzip coreutils procps iproute2 \
        || warn "some host packages could not be installed; verifying the commands below" ;;
    dnf|yum)
      pkg_install ca-certificates curl gnupg2 jq openssl tar gzip coreutils procps-ng iproute \
        || warn "some host packages could not be installed; verifying the commands below" ;;
    apk)
      pkg_install ca-certificates curl gnupg jq openssl tar gzip coreutils procps iproute2 \
        || warn "some host packages could not be installed; verifying the commands below" ;;
    *)
      note "no supported package manager found; verifying the required commands instead" ;;
  esac
  local missing=() c
  for c in bash sed grep awk head tr base64 od mktemp date tar gzip curl; do
    have "$c" || missing+=("$c")
  done
  if [[ "${#missing[@]}" -gt 0 ]]; then
    die "these required commands are still missing: ${missing[*]}; install them and run this script again"
  fi
  if ! have jq; then
    note "jq is unavailable; the script falls back to grep/sed for JSON."
  fi
  ok "host packages are in place"
}

start_docker_daemon() {
  docker_daemon_ok && return 0
  if have systemctl; then systemctl enable --now docker >/dev/null 2>&1 || true; fi
  docker_daemon_ok && return 0
  if have service; then service docker start >/dev/null 2>&1 || true; fi
  local i=0
  while (( i < 30 )); do
    docker_daemon_ok && return 0
    sleep 2
    i=$((i + 1))
  done
  return 1
}

install_docker_apt() {
  local distro codename arch
  distro="$(docker_distro)"
  codename="$(docker_codename)"
  arch="$(dpkg --print-architecture 2>/dev/null || printf '%s' "${ARCH_ARCH}")"
  if [[ -z "${codename}" ]]; then
    warn "could not determine the release codename for the Docker ${distro} repository"
    return 1
  fi
  pkg_install ca-certificates curl gnupg || return 1
  install -m 0755 -d /etc/apt/keyrings
  if have gpg; then
    curl_ "https://download.docker.com/linux/${distro}/gpg" -o /tmp/pluglms-docker.gpg || return 1
    gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg /tmp/pluglms-docker.gpg 2>/dev/null \
      || cp /tmp/pluglms-docker.gpg /etc/apt/keyrings/docker.gpg
    rm -f /tmp/pluglms-docker.gpg
  else
    curl_ "https://download.docker.com/linux/${distro}/gpg" -o /etc/apt/keyrings/docker.gpg || return 1
  fi
  chmod a+r /etc/apt/keyrings/docker.gpg
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/%s %s stable\n' \
    "${arch}" "${distro}" "${codename}" > /etc/apt/sources.list.d/docker.list
  apt-get update -qq || warn "apt-get update reported errors; continuing"
  pkg_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

install_docker_script() {
  # Official fallback for hosts where the distribution repository does not
  # match (unknown codename, no apt, ...). It installs Docker Engine together
  # with the Compose and buildx plugins.
  local installer
  installer="$(mktemp)"
  if ! curl_ https://get.docker.com -o "${installer}"; then
    rm -f "${installer}"
    return 1
  fi
  if sh "${installer}"; then
    rm -f "${installer}"
    return 0
  fi
  rm -f "${installer}"
  return 1
}

install_docker() {
  if docker_daemon_ok; then
    ok "Docker Engine $(docker version --format '{{.Server.Version}}' 2>/dev/null || printf '?') is available."
    return 0
  fi
  step "Installing Docker Engine"
  if have docker; then
    note "the Docker CLI is installed but the daemon is not answering; starting it"
    if start_docker_daemon; then
      ok "Docker Engine $(docker version --format '{{.Server.Version}}' 2>/dev/null || printf '?') is available."
      return 0
    fi
    if have journalctl; then journalctl -u docker --no-pager -n 20 2>/dev/null || true; fi
    die "the Docker daemon is not running; start it with 'systemctl start docker' and run this script again"
  fi
  case "${PKG_MANAGER}" in
    apt) install_docker_apt || warn "the official Docker repository could not be used; trying the install script" ;;
    dnf|yum|apk) pkg_install docker docker-compose || true ;;
    *) : ;;
  esac
  if ! have docker; then
    note "falling back to the official Docker install script (get.docker.com)"
    install_docker_script \
      || die "Docker could not be installed automatically; follow https://docs.docker.com/engine/install/ and run this script again"
  fi
  have docker || die "the Docker CLI is still missing after installation"
  start_docker_daemon \
    || die "the Docker daemon did not start; check 'journalctl -u docker' and run this script again"
  if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]] && have usermod; then
    usermod -aG docker "${SUDO_USER}" >/dev/null 2>&1 || true
  fi
  ok "Docker Engine $(docker version --format '{{.Server.Version}}' 2>/dev/null || printf '?') is available."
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

# Removes a key from the environment file (used to clean up keys that older
# installer versions wrote).
env_unset() {
  local key="$1" tmp
  [[ -f "${ENV_FILE}" ]] || return 0
  tmp="$(mktemp)"
  grep -vE "^${key}=" "${ENV_FILE}" > "${tmp}" || true
  cat "${tmp}" > "${ENV_FILE}"
  rm -f "${tmp}"
  chmod 600 "${ENV_FILE}" 2>/dev/null || true
}

# Docker rejects a repository path that contains uppercase letters, so an
# older .env (GHCR_OWNER=MASolutionExpert) can never be pulled. The owner is
# normalized in place, which repairs the .env instead of only the pull.
normalize_image_owner() {
  local owner owner_lc
  owner="$(env_get GHCR_OWNER)"
  [[ -n "${owner}" ]] || owner="${DEFAULT_GHCR_OWNER}"
  owner_lc="$(lowercase "${owner}")"
  if [[ "${owner}" != "${owner_lc}" ]]; then
    note "GHCR_OWNER='${owner}' is not a valid Docker repository path; using '${owner_lc}'"
    env_set GHCR_OWNER "${owner_lc}"
  fi
  GHCR_OWNER="${owner_lc}"
}

# Keep .env in sync with the reference that was actually pulled: docker compose
# reads GHCR_OWNER and IMAGE_TAG from the same file.
sync_image_env() {
  local owner="$1" tag="$2"
  if [[ "$(env_get GHCR_OWNER)" != "${owner}" ]]; then
    env_set GHCR_OWNER "${owner}"
    note "updated GHCR_OWNER in ${ENV_FILE} to '${owner}'"
  fi
  if [[ "$(env_get IMAGE_TAG)" != "${tag}" ]]; then
    env_set IMAGE_TAG "${tag}"
    note "updated IMAGE_TAG in ${ENV_FILE} to '${tag}'"
  fi
  GHCR_OWNER="${owner}"
  IMAGE_TAG="${tag}"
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
  if [[ -z "${COMPOSE_PROJECT_NAME:-}" ]]; then
    COMPOSE_PROJECT_NAME="pluglms"
    export COMPOSE_PROJECT_NAME
  fi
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
  app_port="${APP_PORT:-8080}"
  tag="${TAG_OVERRIDE:-${DEFAULT_TAG}}"
  umask 077
  {
    printf '# Generated by deploy/install.sh on %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '# Edit values here; re-running the installer keeps this file intact.\n\n'
    printf 'NODE_ENV=production\n'
    printf 'APP_PORT=%s\n' "${app_port}"
    # Public base URL of the deployment. Required in production: the application
    # refuses to start without it. The installer fills it in below.
    printf 'APP_ORIGIN=\n\n'
    printf '# PostgreSQL\n'
    printf 'POSTGRES_USER=pluglms\n'
    printf 'POSTGRES_PASSWORD=%s\n' "${pg_pass}"
    printf 'POSTGRES_DB=pluglms\n'
    printf 'DATABASE_URL=postgresql://pluglms:%s@127.0.0.1:5432/pluglms?schema=public\n\n' "${pg_pass}"
    printf '# JWT and settings encryption\n'
    printf 'JWT_ACCESS_SECRET=%s\n' "$(rand_secret)"
    printf 'JWT_REFRESH_SECRET=%s\n' "$(rand_secret)"
    printf 'SETTINGS_ENCRYPTION_KEY=%s\n' "${enc_key}"
    # Pepper mixed into the OTP hash (HMAC-SHA-256).
    printf 'OTP_PEPPER=%s\n\n' "$(rand_secret)"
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
    printf 'MAINTENANCE_ENABLED=true\n'
    # Empty keeps every finished exam attempt forever (the owner decides).
    printf 'EXAM_ATTEMPT_RETENTION_DAYS=\n'
    printf 'MAINTENANCE_DRY_RUN=false\n\n'
    printf '# Participant join links (one-time, expiring invitations)\n'
    printf 'JOIN_LINK_TTL_HOURS=72\n\n'
    printf '# Container image\n'
    printf 'IMAGE_TAG=%s\n' "${tag}"
    printf 'GHCR_OWNER=%s\n' "${DEFAULT_GHCR_OWNER}"
  } > "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  umask 022
  ok "created ${ENV_FILE} with random secrets"
}

# Best-effort IPv4 address of the host, used to pre-fill APP_ORIGIN.
detect_host_ip() {
  local ip=""
  if have hostname; then
    ip="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)"
  fi
  if [[ -z "${ip}" ]] && have ip; then
    ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.*src \([0-9.]*\).*/\1/p' | head -n 1 || true)"
  fi
  printf '%s' "${ip}"
}

# Default public origin of this host: http://<host-ip>:<port>. It is only a
# starting value: the application reads APP_ORIGIN, never the request headers.
detect_default_origin() {
  local port="${1:-8080}" ip
  ip="$(detect_host_ip)"
  [[ -n "${ip}" ]] || return 0
  printf 'http://%s:%s' "${ip}" "${port}"
}

# The application refuses to start in production without an OTP pepper and a
# public origin. An .env written by an older installer has no pepper yet, so one
# is generated here; a missing origin is filled with the detected host address
# and reported loudly, because the application itself never guesses it.
ensure_runtime_config() {
  local pepper origin detected port
  pepper="$(env_get OTP_PEPPER)"
  if [[ -z "${pepper}" || "${pepper}" == *CHANGE_ME* ]]; then
    env_set OTP_PEPPER "$(rand_secret)"
    note "OTP_PEPPER was missing in ${ENV_FILE}; a random pepper was generated (pending OTP codes stop working)"
  fi
  origin="$(env_get APP_ORIGIN)"
  if [[ -z "${origin}" ]]; then
    port="${APP_PORT:-}"
    [[ -n "${port}" ]] || port="$(env_get APP_PORT)"
    detected="$(detect_default_origin "${port:-8080}")"
    if [[ -z "${detected}" ]]; then
      die "APP_ORIGIN is not set in ${ENV_FILE} and the host address could not be detected; set APP_ORIGIN to the public base URL (for example https://lms.example.com) and run the installer again"
    fi
    env_set APP_ORIGIN "${detected}"
    note "APP_ORIGIN was empty; it is now ${detected}. Set the public domain in ${ENV_FILE} if the app is reached under another name."
  fi
}

ensure_env() {
  step "Preparing the environment"
  local first_run=0 app_origin otp_pepper origin_default
  if [[ -f "${ENV_FILE}" ]]; then
    ok "keeping the existing ${ENV_FILE}"
    chmod 600 "${ENV_FILE}" 2>/dev/null || true
  else
    write_fresh_env
    first_run=1
  fi
  [[ -n "${TAG_OVERRIDE}" ]] && env_set IMAGE_TAG "${TAG_OVERRIDE}"
  if [[ -z "$(env_get IMAGE_TAG)" ]]; then
    env_set IMAGE_TAG "${DEFAULT_TAG}"
  fi
  if [[ -z "$(env_get GHCR_OWNER)" ]]; then
    env_set GHCR_OWNER "${DEFAULT_GHCR_OWNER}"
  fi
  normalize_image_owner
  # Interactive prompts: only on the first run, only on a TTY, and only for
  # values the operator has not already supplied through flags or .env.
  if [[ "${first_run}" == "1" ]] && interactive; then
    local ans admin_pass confirm_run
    prompt ans "Application port" "$(env_get APP_PORT)"
    env_set APP_PORT "${ans}"
    # The public origin is mandatory in production. The detected host address is
    # only the default; the operator can type the real domain instead.
    if [[ -z "$(env_get APP_ORIGIN)" ]]; then
      origin_default="$(detect_default_origin "$(env_get APP_PORT)")"
      if [[ -n "${origin_default}" ]]; then
        env_set APP_ORIGIN "${origin_default}"
      fi
    fi
    prompt ans "Public base URL (APP_ORIGIN — required, e.g. https://lms.example.com)" "$(env_get APP_ORIGIN)"
    env_set APP_ORIGIN "${ans}"
    prompt ans "Super-admin username" "$(env_get SUPER_ADMIN_USERNAME)"
    env_set SUPER_ADMIN_USERNAME "${ans}"
    prompt_password admin_pass "Super-admin password (blank to keep the generated one)"
    if [[ -n "${admin_pass}" ]]; then
      env_set SUPER_ADMIN_PASSWORD "${admin_pass}"
    fi
    note "SMS and webinar (PlugNmeet) can be configured later from the super-admin panel."
    if confirm "Start the installation now?" "yes"; then
      confirm_run=1
    else
      confirm_run=0
    fi
    [[ "${confirm_run}" == "1" ]] || die "installation cancelled by the operator"
  fi
  # The application refuses to start in production without an OTP pepper and a
  # public origin, so both are prepared before the stack is started.
  ensure_runtime_config
  missing=0
  for key in DATABASE_URL JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER APP_ORIGIN SUPER_ADMIN_PASSWORD; do
    if [[ -z "$(env_get "${key}")" ]]; then
      err "missing or empty in ${ENV_FILE}: ${key}"
      missing=1
    fi
  done
  [[ "${missing}" == "0" ]] || die "fill the reported keys in ${ENV_FILE} and run the installer again"
  # The application has no fallback signing secret and refuses to start with a
  # weak one, so an unusable secret is reported here instead of failing later
  # as a container that never becomes healthy.
  weak=0
  for key in JWT_ACCESS_SECRET JWT_REFRESH_SECRET; do
    value="$(env_get "${key}")"
    if [[ "${#value}" -lt 32 ]]; then
      err "${key} in ${ENV_FILE} is shorter than 32 characters; the application would refuse to start"
      weak=1
    elif [[ "${value}" == *CHANGE_ME* ]]; then
      err "${key} in ${ENV_FILE} still contains the sample placeholder; generate a real random secret"
      weak=1
    fi
  done
  # APP_ORIGIN must be an absolute http(s) URL: the application refuses to start
  # otherwise, and a wrong value silently breaks every participant link.
  app_origin="$(env_get APP_ORIGIN)"
  if [[ ! "${app_origin}" =~ ^https?://[^[:space:]/]+/?$ ]]; then
    err "APP_ORIGIN in ${ENV_FILE} is not an absolute http(s) URL without a path (got '${app_origin}')"
    weak=1
  fi
  # The pepper is mixed into every OTP hash, so a weak one defeats it.
  otp_pepper="$(env_get OTP_PEPPER)"
  if [[ "${#otp_pepper}" -lt 16 || "${otp_pepper}" == *CHANGE_ME* ]]; then
    err "OTP_PEPPER in ${ENV_FILE} is missing, shorter than 16 characters or still the sample placeholder"
    weak=1
  fi
  [[ "${weak}" == "0" ]] || die "replace the reported secrets in ${ENV_FILE} and run the installer again"
  APP_PORT="$(env_get APP_PORT)"
  [[ -n "${APP_PORT}" ]] || { APP_PORT="8080"; env_set APP_PORT "${APP_PORT}"; }
  IMAGE_TAG="$(env_get IMAGE_TAG)"
  normalize_image_owner
  normalize_database_target
}

# ---------------------------------------------------------------------------
# docker compose plugin
# ---------------------------------------------------------------------------
probe_compose() {
  if docker_daemon_ok && docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD="docker compose"
    return 0
  fi
  if have docker-compose; then
    COMPOSE_CMD="docker-compose"
    return 0
  fi
  return 1
}

install_compose_standalone() {
  # Last resort: the released Compose v2 binary (no package repository needed).
  local url="https://github.com/docker/compose/releases/latest/download/docker-compose-linux-${ARCH_ARCH}"
  curl_ -L "${url}" -o /usr/local/bin/docker-compose || { rm -f /usr/local/bin/docker-compose; return 1; }
  chmod +x /usr/local/bin/docker-compose
  return 0
}

ensure_compose() {
  step "Preparing Docker Compose"
  if probe_compose; then
    [[ "${COMPOSE_CMD}" == "docker compose" ]] \
      && ok "Docker Compose v2 is available" \
      || note "using the standalone docker-compose binary"
    return 0
  fi
  if ! start_docker_daemon; then
    die "the Docker daemon is not running; start it and run this script again"
  fi
  note "installing the Compose v2 plugin"
  case "${PKG_MANAGER}" in
    apt)  pkg_install docker-compose-plugin || pkg_install docker-compose-v2 || warn "the Compose plugin package is unavailable" ;;
    dnf|yum) pkg_install docker-compose-plugin || pkg_install docker-compose || warn "the Compose plugin package is unavailable" ;;
    apk)  pkg_install docker-cli-compose || warn "the Compose plugin package is unavailable" ;;
    *)    : ;;
  esac
  if ! probe_compose; then
    note "installing the standalone Compose v2 binary"
    install_compose_standalone || warn "the standalone Compose binary could not be downloaded"
  fi
  probe_compose \
    || die "Docker Compose is still missing; install docker-compose-plugin and run this script again"
  ok "Docker Compose is available (${COMPOSE_CMD})"
}

bootstrap_host() {
  # Prepares the host completely: packages, Docker Engine, Compose plugin.
  # Runs before the menu is shown so the operator never sees a menu on a host
  # that cannot run the stack yet.
  if [[ "${BOOTSTRAP_DONE:-0}" == "1" ]]; then
    return 0
  fi
  detect_host
  ensure_base_packages
  install_docker
  ensure_compose
  detect_compose || die "Docker Compose is required"
  BOOTSTRAP_DONE=1
  ok "the host is ready for PlugLMS"
}

preflight() {
  step "Checking prerequisites"
  local missing=() c
  for c in bash sed grep awk head tr base64 od mktemp date curl; do
    have "$c" || missing+=("$c")
  done
  if [[ "${#missing[@]}" -gt 0 ]]; then
    die "missing required commands: ${missing[*]}; install them and run this script again"
  fi
  have docker || die "Docker is not installed; re-run the script so it can be installed"
  have jq || note "jq is unavailable; the script falls back to grep/sed for JSON."
  ok "prerequisites are satisfied"
}

# ---------------------------------------------------------------------------
# PostgreSQL on the host
# ---------------------------------------------------------------------------
# PostgreSQL is installed like any other server program: the distribution
# package manager installs it, the host runs it as a service and the installer
# creates the application role and database. The application container only
# talks to it over 127.0.0.1, so no database image has to be pulled from a
# registry and no data volume has to be managed by Docker.

# Percent-encodes a value for use in a database URL.
url_encode() {
  local raw="$1"
  if have jq; then
    printf '%s' "${raw}" | jq -sRr @uri
    return 0
  fi
  local out="" i c
  for (( i = 0; i < ${#raw}; i++ )); do
    c="${raw:i:1}"
    case "${c}" in
      [A-Za-z0-9.~_-]) out+="${c}" ;;
      *) out+=$(printf '%%%02X' "'${c}") ;;
    esac
  done
  printf '%s' "${out}"
}

# Decodes a percent-encoded value taken from a database URL.
url_decode() {
  local raw="$1" out="" i hex
  raw="${raw//+/ }"
  for (( i = 0; i < ${#raw}; i++ )); do
    if [[ "${raw:i:1}" == "%" && "${raw:i+1:2}" =~ ^[0-9A-Fa-f]{2}$ ]]; then
      printf -v hex '%b' "\\x${raw:i+1:2}"
      out+="${hex}"
      i=$((i + 2))
    else
      out+="${raw:i:1}"
    fi
  done
  printf '%s' "${out}"
}

# Quotes a value as a SQL string literal.
sql_quote() {
  local s="$1"
  s="${s//\'/\'\'}"
  printf "'%s'" "${s}"
}

# Splits a PostgreSQL URL into its parts (DB_URL_USER, DB_URL_PASSWORD,
# DB_URL_HOST, DB_URL_PORT, DB_URL_NAME).
parse_database_url() {
  local url="$1" rest userinfo hostport name
  DB_URL_USER=""; DB_URL_PASSWORD=""; DB_URL_HOST=""; DB_URL_PORT=""; DB_URL_NAME=""
  [[ -n "${url}" ]] || return 0
  rest="${url#*://}"
  rest="${rest%%\?*}"
  userinfo=""
  if [[ "${rest}" == *"@"* ]]; then
    # The password may contain an unencoded '@', so the user information ends
    # at the last '@' of the URL.
    userinfo="${rest%@*}"
    rest="${rest##*@}"
  fi
  if [[ "${userinfo}" == *":"* ]]; then
    DB_URL_USER="$(url_decode "${userinfo%%:*}")"
    DB_URL_PASSWORD="$(url_decode "${userinfo#*:}")"
  else
    DB_URL_USER="$(url_decode "${userinfo}")"
  fi
  hostport="${rest%%/*}"
  if [[ "${rest}" == *"/"* ]]; then
    name="${rest#*/}"
  else
    name=""
  fi
  if [[ "${hostport}" == *":"* ]]; then
    DB_URL_HOST="${hostport%%:*}"
    DB_URL_PORT="${hostport##*:}"
  else
    DB_URL_HOST="${hostport}"
  fi
  DB_URL_NAME="$(url_decode "${name}")"
}

# True when the local PostgreSQL server accepts connections.
postgres_ready() {
  have pg_isready || return 1
  pg_isready -h "${DB_HOST}" -p "${DB_PORT}" -q >/dev/null 2>&1
}

# Starts the PostgreSQL service with whichever init system the host uses.
start_postgres_service() {
  local rc=0
  # The RHEL family keeps the data directory in a separate setup step.
  if have postgresql-setup; then
    postgresql-setup initdb >/dev/null 2>&1 || true
  fi
  if have systemctl; then
    systemctl enable postgresql >/dev/null 2>&1 || true
    systemctl start postgresql >/dev/null 2>&1 && return 0
    rc=$?
  fi
  if have service; then
    service postgresql start >/dev/null 2>&1 && return 0
    rc=$?
  fi
  if have pg_ctlcluster; then
    local ver
    for ver in 16 15 14 13 12; do
      pg_ctlcluster "${ver}" main start >/dev/null 2>&1 && return 0
    done
  fi
  return "${rc}"
}

# Waits until the local PostgreSQL server accepts connections.
wait_for_postgres() {
  local i=0
  while (( i < 30 )); do
    postgres_ready && return 0
    sleep 2
    i=$((i + 1))
  done
  return 1
}

# Runs a SQL file as the PostgreSQL superuser.
psql_as_postgres() {
  local file="$1" rc=0
  if [[ "$(id -un)" == "postgres" ]]; then
    psql -v ON_ERROR_STOP=1 -t -A -f "${file}" || rc=$?
  elif have runuser && id postgres >/dev/null 2>&1; then
    runuser -u postgres -- psql -v ON_ERROR_STOP=1 -t -A -f "${file}" || rc=$?
  elif have su && id postgres >/dev/null 2>&1; then
    su postgres -s /bin/sh -c "psql -v ON_ERROR_STOP=1 -t -A -f '${file}'" || rc=$?
  else
    err "cannot run PostgreSQL commands as the postgres user"
    return 1
  fi
  return "${rc}"
}

# Runs one SQL statement as the PostgreSQL superuser and prints its output.
psql_query_as_postgres() {
  local sql="$1" file rc=0 out=""
  file="$(mktemp /tmp/pluglms-pgq-XXXXXX.sql)"
  chmod 644 "${file}"
  printf '%s\n' "${sql}" > "${file}"
  out="$(psql_as_postgres "${file}")" || rc=$?
  rm -f "${file}"
  [[ "${rc}" -eq 0 ]] || return "${rc}"
  printf '%s' "${out}"
}

# Creates (or updates) the application role and the application database.
ensure_database_objects() {
  local db_user db_pass db_name role_q pass_q db_q file
  db_user="$(env_get POSTGRES_USER)"; db_user="${db_user:-pluglms}"
  db_name="$(env_get POSTGRES_DB)"; db_name="${db_name:-pluglms}"
  db_pass="$(env_get POSTGRES_PASSWORD)"
  if [[ -z "${db_pass}" ]]; then
    err "POSTGRES_PASSWORD is empty in ${ENV_FILE}; the database role cannot be created"
    return 1
  fi
  if ! printf '%s' "${db_user}" | grep -Eq '^[A-Za-z_][A-Za-z0-9_$]*$'; then
    err "invalid PostgreSQL user name: ${db_user}"
    return 1
  fi
  if ! printf '%s' "${db_name}" | grep -Eq '^[A-Za-z_][A-Za-z0-9_$]*$'; then
    err "invalid PostgreSQL database name: ${db_name}"
    return 1
  fi
  role_q="$(sql_quote "${db_user}")"
  pass_q="$(sql_quote "${db_pass}")"
  db_q="$(sql_quote "${db_name}")"

  file="$(mktemp /tmp/pluglms-pg-XXXXXX.sql)"
  chmod 644 "${file}"
  {
    printf 'DO $pluglms$\n'
    printf 'BEGIN\n'
    printf '  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = %s) THEN\n' "${role_q}"
    printf '    CREATE ROLE %s LOGIN PASSWORD %s;\n' "${db_user}" "${pass_q}"
    printf '  ELSE\n'
    printf '    ALTER ROLE %s LOGIN PASSWORD %s;\n' "${db_user}" "${pass_q}"
    printf '  END IF;\n'
    printf 'END\n'
    printf '$pluglms$;\n'
  } > "${file}"
  if ! psql_as_postgres "${file}"; then
    rm -f "${file}"
    err "the PostgreSQL role ${db_user} could not be created"
    return 1
  fi
  rm -f "${file}"

  # CREATE DATABASE cannot run inside a transaction, so it is issued directly.
  if [[ "$(psql_query_as_postgres "SELECT 1 FROM pg_database WHERE datname = ${db_q};" | tr -d '[:space:]')" != "1" ]]; then
    file="$(mktemp /tmp/pluglms-pg-XXXXXX.sql)"
    chmod 644 "${file}"
    printf 'CREATE DATABASE %s OWNER %s;\n' "${db_name}" "${db_user}" > "${file}"
    if ! psql_as_postgres "${file}"; then
      rm -f "${file}"
      err "the PostgreSQL database ${db_name} could not be created"
      return 1
    fi
    rm -f "${file}"
  fi

  file="$(mktemp /tmp/pluglms-pg-XXXXXX.sql)"
  chmod 644 "${file}"
  printf 'GRANT ALL ON SCHEMA public TO %s;\n' "${db_user}" > "${file}"
  if ! psql_as_postgres "${file}"; then
    rm -f "${file}"
    warn "the public schema of ${db_name} could not be granted to ${db_user}"
    return 1
  fi
  rm -f "${file}"
  ok "the PostgreSQL role ${db_user} and database ${db_name} are ready"
}

# Makes sure the application can connect over the loopback interface with its
# password. Some distributions ship an "ident" rule for 127.0.0.1, which would
# reject the password authentication of the application.
ensure_pg_hba_rule() {
  local db_user db_name hba_file line tmp
  db_user="$(env_get POSTGRES_USER)"; db_user="${db_user:-pluglms}"
  db_name="$(env_get POSTGRES_DB)"; db_name="${db_name:-pluglms}"
  hba_file="$(psql_query_as_postgres "SHOW hba_file;" 2>/dev/null | tr -d '[:space:]')"
  [[ -n "${hba_file}" && -f "${hba_file}" ]] || return 0
  line="host ${db_name} ${db_user} 127.0.0.1/32 md5"
  if grep -qF "${line}" "${hba_file}"; then
    return 0
  fi
  tmp="$(mktemp)"
  {
    printf '# PlugLMS installer: password access for the application role\n'
    printf '%s\n' "${line}"
    cat "${hba_file}"
  } > "${tmp}"
  cat "${tmp}" > "${hba_file}"
  rm -f "${tmp}"
  psql_query_as_postgres "SELECT pg_reload_conf();" >/dev/null 2>&1 || true
  ok "the PostgreSQL access rule for ${db_user} was added to ${hba_file}"
}

# Installs the PostgreSQL server package (host install, not a container).
install_postgres_server() {
  step "Installing PostgreSQL"
  case "${PKG_MANAGER}" in
    apt)
      # PostgreSQL 16 is preferred when the distribution repository offers it.
      local candidate=""
      candidate="$(apt-cache policy postgresql-16 2>/dev/null | awk '/Candidate:/ {print $2; exit}')"
      if [[ -n "${candidate}" && "${candidate}" != "(none)" ]]; then
        pkg_install postgresql-16 && return 0
      fi
      pkg_install postgresql
      ;;
    dnf|yum) pkg_install postgresql-server postgresql ;;
    apk)     pkg_install postgresql postgresql-client ;;
    *) err "no supported package manager; install PostgreSQL manually"; return 1 ;;
  esac
}

# Installs the PostgreSQL client tools (psql, pg_dump).
install_postgres_client() {
  case "${PKG_MANAGER}" in
    apt) pkg_install postgresql-client ;;
    dnf|yum) pkg_install postgresql ;;
    apk) pkg_install postgresql-client ;;
    *) : ;;
  esac
}

# Prepares the database: host package, running service and database objects.
ensure_database() {
  step "Preparing PostgreSQL"
  install_postgres_client || warn "the PostgreSQL client tools could not be installed; backups may not work"
  if [[ "${DB_EXTERNAL}" == "1" ]]; then
    note "DATABASE_URL points to a PostgreSQL server outside this host; the local service is not managed"
    return 0
  fi
  install_postgres_server || die "PostgreSQL could not be installed on this host"
  if ! postgres_ready; then
    info "starting the PostgreSQL service"
    start_postgres_service || true
    if ! wait_for_postgres; then
      err "the PostgreSQL service did not accept connections on ${DB_HOST}:${DB_PORT}"
      if have journalctl; then
        note "recent PostgreSQL logs:"
        journalctl -u postgresql --no-pager -n 30 2>/dev/null || true
      fi
      return 1
    fi
  fi
  ok "PostgreSQL is running on ${DB_HOST}:${DB_PORT}"
  ensure_database_objects || die "the application database could not be prepared"
  ensure_pg_hba_rule || warn "the PostgreSQL access rule could not be checked"
}

# Reads DATABASE_URL, decides between the local and an external database and
# repairs an .env written by an older installer (host "db").
normalize_database_target() {
  local url host user pass name port enc_pass new_url
  url="$(env_get DATABASE_URL)"
  [[ -n "${url}" ]] || return 0
  # An .env written by an older installer can still carry a database image
  # reference; the database is a host package now, so the key is dropped.
  [[ -n "$(env_get POSTGRES_IMAGE)" ]] && env_unset POSTGRES_IMAGE
  parse_database_url "${url}"
  host="${DB_URL_HOST}"
  user="${DB_URL_USER}"
  pass="${DB_URL_PASSWORD}"
  name="${DB_URL_NAME}"
  port="${DB_URL_PORT}"
  case "${host}" in
    ""|db|localhost|127.0.0.1|::1)
      DB_EXTERNAL=0
      ;;
    *)
      DB_EXTERNAL=1
      note "DATABASE_URL points to the external PostgreSQL server '${host}'; the local database is not managed"
      return 0
      ;;
  esac
  # The local database is the only supported target: the host name of the
  # connection is always the loopback interface.
  if [[ "${host}" != "${DB_HOST}" || "${port}" != "${DB_PORT}" ]]; then
    note "the database host in ${ENV_FILE} is updated from '${host:-unknown}' to ${DB_HOST}"
  fi
  env_set POSTGRES_USER "${user:-pluglms}"
  env_set POSTGRES_DB "${name:-pluglms}"
  [[ -n "${pass}" ]] && env_set POSTGRES_PASSWORD "${pass}"
  enc_pass="$(url_encode "${pass:-$(env_get POSTGRES_PASSWORD)}")"
  new_url="postgresql://$(url_encode "${user:-pluglms}"):${enc_pass}@${DB_HOST}:${DB_PORT}/${name:-pluglms}?schema=public"
  if [[ "${new_url}" != "${url}" ]]; then
    env_set DATABASE_URL "${new_url}"
    note "DATABASE_URL in ${ENV_FILE} now points to the local PostgreSQL service"
  fi
}

# ---------------------------------------------------------------------------
# stack lifecycle
# ---------------------------------------------------------------------------
app_container_id() {
  docker ps --filter "label=com.docker.compose.project=pluglms" \
            --filter "label=com.docker.compose.service=app" \
            --format '{{.ID}}' | head -n 1
}

# The ID of the compose container of a service, including stopped ones.
service_container_id() {
  docker ps -a --filter "label=com.docker.compose.project=pluglms" \
                 --filter "label=com.docker.compose.service=${1}" \
                 --format '{{.ID}}' | head -n 1
}

# The docker state of a service container: created, running, exited, dead...
service_container_state() {
  local cid
  cid="$(service_container_id "${1}")"
  [[ -n "${cid}" ]] || { printf 'absent'; return 0; }
  docker inspect --format '{{.State.Status}}' "${cid}" 2>/dev/null || printf 'unknown'
}


fetch_image() {
  step "Pulling the release image"
  local owner repo tag tag_lc
  owner="$(lowercase "${GHCR_OWNER:-${DEFAULT_GHCR_OWNER}}")"
  repo="ghcr.io/${owner}/pluglms"
  tag="${IMAGE_TAG:-${DEFAULT_TAG}}"
  tag_lc="$(lowercase "${tag}")"
  info "image: ${repo}:${tag}"
  if docker pull "${repo}:${tag}"; then
    ok "pulled ${repo}:${tag}"
    sync_image_env "${owner}" "${tag}"
    return 0
  fi
  # The release tags are published in lowercase; an older .env may still carry
  # a mixed-case tag, so retry once with the normalized tag before failing.
  if [[ "${tag_lc}" != "${tag}" ]]; then
    warn "tag '${tag}' could not be pulled; retrying with '${tag_lc}'"
    if docker pull "${repo}:${tag_lc}"; then
      ok "pulled ${repo}:${tag_lc}"
      sync_image_env "${owner}" "${tag_lc}"
      return 0
    fi
  fi
  err "could not pull ${repo}:${tag}"
  note "check that the release tag exists and that the host can reach ghcr.io"
  return 1
}

start_stack() {
  step "Starting the stack"
  local output rc=0
  output="$(COMPOSE_PROJECT_NAME=pluglms compose up -d 2>&1)" || rc=$?
  if [[ -n "${output}" ]]; then
    printf '%s\n' "${output}"
  fi
  if [[ "${rc}" -ne 0 ]]; then
    err "docker compose could not start the stack (exit code ${rc})"
    return 1
  fi
  # compose may report success even when an image could not be pulled, so the
  # containers are checked directly before the script waits for the health.
  local service state
  for service in app; do
    state="$(service_container_state "${service}")"
    if [[ "${state}" != "running" && "${state}" != "created" && "${state}" != "restarting" ]]; then
      err "the ${service} container is not running (state: ${state})"
      COMPOSE_PROJECT_NAME=pluglms compose logs --tail 40 "${service}" || true
      return 1
    fi
  done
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
    # A container that exited will never become healthy: fail now instead of
    # waiting for the whole health timeout.
    local service
    for service in app; do
      status="$(service_container_state "${service}")"
      if [[ "${status}" == "exited" || "${status}" == "dead" ]]; then
        err "the ${service} container stopped before the app became healthy (${status})"
        note "recent container logs:"
        COMPOSE_PROJECT_NAME=pluglms compose logs --tail 40 "${service}" || true
        return 1
      fi
    done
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
  if have pg_isready; then
    if pg_isready -h "${DB_HOST}" -p "${DB_PORT}" -q >/dev/null 2>&1; then
      info "PostgreSQL: accepting connections on ${DB_HOST}:${DB_PORT}"
    else
      warn "PostgreSQL: not accepting connections on ${DB_HOST}:${DB_PORT}"
    fi
  else
    info "PostgreSQL: pg_isready is not installed on this host"
  fi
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
  printf ' Upgrade later with: sudo bash deploy/install.sh --upgrade\n'
  printf '=================================================================\n'
}

# ---------------------------------------------------------------------------
# menu actions
# ---------------------------------------------------------------------------
BACKUP_DIR="backups"

do_install() {
  bootstrap_host
  preflight
  ensure_env
  ensure_database || die "PostgreSQL could not be prepared on this host"
  fetch_image || die "the configured image tag could not be pulled; adjust IMAGE_TAG or --image-tag and try again"
  start_stack || die "the containers could not be started"
  wait_for_health || die "the application did not become healthy"
  print_summary
}

do_update() {
  step "Updating PlugLMS"
  info "this recreates the running containers and keeps your .env unchanged"
  bootstrap_host
  preflight
  if [[ ! -f "${ENV_FILE}" ]]; then
    die "no ${ENV_FILE} found; run the installer first (or --yes to install)"
  fi
  local current="$(env_get IMAGE_TAG)"
  if interactive && [[ -z "${TAG_OVERRIDE}" ]]; then
    prompt TAG_OVERRIDE "Image tag to deploy" "${current:-${DEFAULT_TAG}}"
  fi
  [[ -n "${TAG_OVERRIDE}" ]] && env_set IMAGE_TAG "${TAG_OVERRIDE}"
  IMAGE_TAG="$(env_get IMAGE_TAG)"
  normalize_image_owner
  normalize_database_target
  APP_PORT="$(env_get APP_PORT)"; APP_PORT="${APP_PORT:-8080}"
  # An .env written by an older installer has no OTP pepper and maybe no public
  # origin: both are prepared here, because the new image refuses to start
  # without them.
  ensure_runtime_config
  if confirm "Back up the database before updating?" "yes"; then
    do_backup || warn "backup failed; continuing with the update"
  fi
  if [[ "${IMAGE_TAG}" == "${current}" ]]; then
    note "the configured tag is already ${IMAGE_TAG}; recreating it anyway"
  fi
  ensure_database || die "PostgreSQL could not be prepared on this host"
  fetch_image || die "could not pull the release image; adjust IMAGE_TAG or --image-tag and try again"
  COMPOSE_PROJECT_NAME=pluglms compose up -d --force-recreate || die "the containers could not be recreated"
  wait_for_health || die "the application did not become healthy after the update"
  ok "update finished (image ${IMAGE_TAG})"
}

do_status() {
  show_status
}

do_logs() {
  step "Container logs (last 100 lines, app)"
  detect_compose || die "Docker Compose is required"
  COMPOSE_PROJECT_NAME=pluglms compose logs --tail 100 app || true
  if have journalctl; then
    step "PostgreSQL logs (last 50 lines)"
    journalctl -u postgresql --no-pager -n 50 2>/dev/null || true
  fi
}

do_backup() {
  step "Backing up the database"
  detect_compose || return 1
  mkdir -p "${BACKUP_DIR}"
  local stamp out host port db_user db_pass db_name
  stamp="$(date +%Y%m%d-%H%M%S)"
  out="${BACKUP_DIR}/pluglms-${stamp}.sql"
  parse_database_url "$(env_get DATABASE_URL)"
  host="${DB_URL_HOST:-${DB_HOST}}"
  port="${DB_URL_PORT:-${DB_PORT}}"
  db_user="${DB_URL_USER:-pluglms}"
  db_pass="${DB_URL_PASSWORD:-$(env_get POSTGRES_PASSWORD)}"
  db_name="${DB_URL_NAME:-pluglms}"
  if ! have pg_dump; then
    err "pg_dump is not installed on this host; install the PostgreSQL client tools first"
    return 1
  fi
  if ! pg_isready -h "${host}" -p "${port}" -q >/dev/null 2>&1; then
    err "the PostgreSQL server on ${host}:${port} is not accepting connections; nothing to back up"
    return 1
  fi
  if PGPASSWORD="${db_pass}" pg_dump -h "${host}" -p "${port}" -U "${db_user}" -d "${db_name}" > "${out}"; then
    ok "database written to ${out}"
    return 0
  fi
  rm -f "${out}"
  err "pg_dump failed; no partial backup was kept"
  return 1
}

do_rollback() {
  step "Rolling back to a previous image tag"
  warn "this reverts the running container; no schema downgrade is attempted"
  local current target
  current="$(env_get IMAGE_TAG)"
  if ! interactive; then
    err "rollback needs an interactive terminal to choose the target tag"
    return 1
  fi
  note "current tag: ${current:-unknown}"
  prompt target "Image tag to roll back to" "${DEFAULT_TAG}"
  [[ -n "${target}" ]] || die "no target tag given"
  if ! confirm "Roll back from ${current} to ${target}?" "no"; then
    note "rollback cancelled"
    return 0
  fi
  if confirm "Back up the database before rolling back?" "yes"; then
    do_backup || warn "backup failed; continuing with the rollback"
  fi
  env_set IMAGE_TAG "${target}"
  IMAGE_TAG="${target}"
  # The compose file requires the origin and the pepper, even for an older image.
  APP_PORT="$(env_get APP_PORT)"; APP_PORT="${APP_PORT:-8080}"
  ensure_runtime_config
  detect_compose || die "Docker Compose is required"
  normalize_database_target
  ensure_database || die "PostgreSQL could not be prepared on this host"
  fetch_image || die "could not pull the target image"
  COMPOSE_PROJECT_NAME=pluglms compose up -d --force-recreate || die "the containers could not be recreated"
  wait_for_health || die "the application did not become healthy after the rollback"
  ok "rolled back to ${target}"
}

# ---------------------------------------------------------------------------
# interactive menu
# ---------------------------------------------------------------------------
print_banner() {
  local banner_tag="${IMAGE_TAG:-}"
  if [[ -z "${banner_tag}" && -f "${ENV_FILE}" ]]; then
    banner_tag="$(env_get IMAGE_TAG)"
  fi
  printf '\n'
  printf '%s%s%s\n' "$C_BLUE" '=================================================================' "$C_OFF"
  printf '%s%s %s%s\n' "$C_BLUE" '  PlugLMS installer v' "$C_OFF" "${INSTALLER_VERSION:-1.5.0}"
  printf '%s%s %s%s\n' "$C_BLUE" '  image tag' "$C_OFF" "${banner_tag:-<not installed>}"
  printf '%s%s\n' "$C_BLUE" '=================================================================' "$C_OFF"
  printf '\n'
}

print_menu() {
  printf '  Select an action:\n'
  printf '  1) Install / repair this host\n'
  printf '  2) Update to a newer image tag\n'
  printf '  3) Status\n'
  printf '  4) Container logs\n'
  printf '  5) Back up the database\n'
  printf '  6) Roll back to a previous image tag\n'
  printf '  q) Quit\n'
}

menu_loop() {
  if ! interactive; then
    die "the menu needs an interactive terminal; use the flags instead (--help)"
  fi
  local choice
  while :; do
    print_banner
    print_menu
    printf '  Menu> '
    if ! read -r choice; then
      printf 'bye\n'
      return 0
    fi
    case "${choice}" in
      1) do_install ;;
      2) do_update ;;
      3) do_status ;;
      4) do_logs ;;
      5) do_backup ;;
      6) do_rollback ;;
      q|Q|"") printf 'bye\n'; return 0 ;;
      *) printf '%s is not a valid option.\n' "${choice}" ;;
    esac
  done
}

# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    err "this script must run as root: sudo bash $0"
    exit 1
  fi
}

main() {
  case "${MODE}" in
    status) show_status ;;
    menu)
      require_root
      bootstrap_host
      menu_loop
      ;;
    upgrade)
      require_root
      do_update
      ;;
    install)
      require_root
      bootstrap_host
      if interactive; then
        menu_loop
      else
        do_install
      fi
      ;;
  esac
}

main "$@"
