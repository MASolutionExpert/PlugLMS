#!/usr/bin/env bash
# =============================================================================
#  PlugLMS - server installation and upgrade bundle
#
#  One command prepares a Debian/Ubuntu host for PlugLMS:
#    * host packages: ca-certificates, curl, gnupg, jq, openssl, tar, gzip,
#      coreutils, procps, iproute2
#    * Docker Engine + the Compose v2 and buildx plugins (official Docker
#      repository, with get.docker.com as the fallback)
#    * the container stack: PostgreSQL (named volume) + the Next.js app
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
DEFAULT_TAG="0.2.0-alpha.8"
# GHCR accepts repository paths in lowercase only, and the release tags are
# published in lowercase; the owner is normalized on every run.
DEFAULT_GHCR_OWNER="masolutionexpert"
INSTALLER_VERSION="1.3.2"
# Docker Hub refuses anonymous pulls from some networks (HTTP 403). The
# PostgreSQL image is therefore pulled from a list of public registries and the
# reference that worked is stored in .env as POSTGRES_IMAGE.
POSTGRES_IMAGE_DEFAULT="postgres:16-alpine"
POSTGRES_IMAGE_MIRRORS=(
  "mirror.gcr.io/library/postgres:16-alpine"
  "public.ecr.aws/docker/library/postgres:16-alpine"
)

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
    printf 'GHCR_OWNER=%s\n' "${DEFAULT_GHCR_OWNER}"
    printf 'POSTGRES_IMAGE=%s\n' "${POSTGRES_IMAGE_DEFAULT}"
  } > "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  umask 022
  ok "created ${ENV_FILE} with random secrets"
}

ensure_env() {
  step "Preparing the environment"
  local first_run=0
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
    prompt ans "Public base URL (APP_ORIGIN, blank to derive from the request)" "$(env_get APP_ORIGIN)"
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
  normalize_image_owner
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

# Pulls the PostgreSQL image, falling back to the public mirrors when Docker
# Hub refuses the pull (HTTP 403). The reference that worked is written to
# .env, so docker compose uses exactly the image that was downloaded.
ensure_postgres_image() {
  step "Preparing the PostgreSQL image"
  local configured="" candidates=() image
  configured="$(env_get POSTGRES_IMAGE)"
  # A reference that the operator configured by hand (an internal registry, a
  # pinned version) is tried first and is never overwritten unless it cannot
  # be obtained.
  if [[ -n "${configured}" ]]; then
    candidates+=("${configured}")
  fi
  for image in "${POSTGRES_IMAGE_DEFAULT}" "${POSTGRES_IMAGE_MIRRORS[@]}"; do
    if [[ "${image}" != "${configured}" ]]; then
      candidates+=("${image}")
    fi
  done
  for image in "${candidates[@]}"; do
    if docker image inspect "${image}" >/dev/null 2>&1; then
      ok "PostgreSQL image is present locally: ${image}"
      [[ "${image}" == "${configured}" ]] || env_set POSTGRES_IMAGE "${image}"
      return 0
    fi
  done
  for image in "${candidates[@]}"; do
    info "pulling ${image}"
    if docker pull "${image}"; then
      ok "pulled ${image}"
      [[ "${image}" == "${configured}" ]] || env_set POSTGRES_IMAGE "${image}"
      return 0
    fi
    warn "could not pull ${image}"
  done
  err "the PostgreSQL image could not be pulled from Docker Hub or any mirror"
  note "set POSTGRES_IMAGE in ${ENV_FILE} to a reachable image reference and run the installer again"
  return 1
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
  for service in db app; do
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
    for service in db app; do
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
  ensure_postgres_image || die "the PostgreSQL image could not be prepared"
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
  APP_PORT="$(env_get APP_PORT)"; APP_PORT="${APP_PORT:-8080}"
  if confirm "Back up the database before updating?" "yes"; then
    do_backup || warn "backup failed; continuing with the update"
  fi
  if [[ "${IMAGE_TAG}" == "${current}" ]]; then
    note "the configured tag is already ${IMAGE_TAG}; recreating it anyway"
  fi
  ensure_postgres_image || die "the PostgreSQL image could not be prepared"
  fetch_image || die "could not pull the release image; adjust IMAGE_TAG or --image-tag and try again"
  COMPOSE_PROJECT_NAME=pluglms compose up -d --force-recreate || die "the containers could not be recreated"
  wait_for_health || die "the application did not become healthy after the update"
  ok "update finished (image ${IMAGE_TAG})"
}

do_status() {
  show_status
}

do_logs() {
  step "Container logs (last 100 lines, app + db)"
  detect_compose || die "Docker Compose is required"
  COMPOSE_PROJECT_NAME=pluglms compose logs --tail 100 || true
}

do_backup() {
  step "Backing up the database"
  detect_compose || return 1
  mkdir -p "${BACKUP_DIR}"
  local stamp out cid
  stamp="$(date +%Y%m%d-%H%M%S)"
  out="${BACKUP_DIR}/pluglms-${stamp}.sql"
  cid="$(docker ps --filter "label=com.docker.compose.project=pluglms" \
                    --filter "label=com.docker.compose.service=db" \
                    --format '{{.ID}}' | head -n 1)"
  if [[ -z "${cid}" ]]; then
    err "the database container is not running; nothing to back up"
    return 1
  fi
  local db_user db_name
  db_user="$(env_get POSTGRES_USER)"; db_user="${db_user:-pluglms}"
  db_name="$(env_get POSTGRES_DB)"; db_name="${db_name:-pluglms}"
  if docker exec "${cid}" pg_dump -U "${db_user}" -d "${db_name}" > "${out}"; then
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
  detect_compose || die "Docker Compose is required"
  ensure_postgres_image || die "the PostgreSQL image could not be prepared"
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
  printf '%s%s %s%s\n' "$C_BLUE" '  PlugLMS installer v' "$C_OFF" "${INSTALLER_VERSION:-1.3.1}"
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
