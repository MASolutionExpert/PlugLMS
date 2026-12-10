#!/usr/bin/env bash
# pluglms-deploy-version: 2.2.5
#
# PlugLMS one-command installer and updater (server side).
#
# Install:  curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh | bash -s -- install
# Update:   sudo pluglms-deploy update   (or: sudo bash /opt/pluglms/deploy.sh update)
#
# Works with or without a terminal: over plain SSH, in hosting panels, in CI.
#
# The script deploys PlugLMS with Docker Compose using prebuilt images from
# GHCR (per release tag). It never builds on the server and never clones the
# repository. See docs/DEPLOY.md.

set -o pipefail

# ============================================================
# Constants
# ============================================================

SCRIPT_VERSION="2.2.5"

INSTALL_DIR="/opt/pluglms"
LOG_DIR="${INSTALL_DIR}/logs"
LOG_FILE="${LOG_DIR}/deploy.log"
BACKUP_DIR="${INSTALL_DIR}/backups"
ENV_FILE="${INSTALL_DIR}/.env"
COMPOSE_FILE="${INSTALL_DIR}/docker-compose.yml"
SELF_PATH="${INSTALL_DIR}/deploy.sh"
GLOBAL_CMD="/usr/local/bin/pluglms-deploy"

GHCR_OWNER="masolutionexpert"
# Used inside the quoted compose heredoc below; shellcheck cannot see it.
# shellcheck disable=SC2034
APP_IMAGE="ghcr.io/${GHCR_OWNER}/pluglms"
TOOLS_IMAGE="ghcr.io/${GHCR_OWNER}/pluglms-tools"
DB_IMAGE="ghcr.io/${GHCR_OWNER}/pluglms-postgres:16-alpine"
REPO_SLUG="MASolutionExpert/PlugLMS"
RAW_URL="https://raw.githubusercontent.com/${REPO_SLUG}/main/scripts/deploy.sh"

DEFAULT_PORT="8080"
DEFAULT_USER="superadmin"

# ============================================================
# Output helpers (Songbird-style UX)
# ============================================================

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET='\033[0m'
  C_BOLD='\033[1m'
  C_DIM='\033[2m'
  C_GREEN='\033[32m'
  C_YELLOW='\033[33m'
  C_RED='\033[31m'
  C_CYAN='\033[36m'
else
  C_RESET='' C_BOLD='' C_DIM='' C_GREEN='' C_YELLOW='' C_RED='' C_CYAN=''
fi

info()  { printf '%b\n' "${C_GREEN}==> ${C_RESET}${C_BOLD}${*}${C_RESET}"; }
warn()  { printf '%b\n' "${C_YELLOW}warning:${C_RESET} ${*}"; }
err()   { printf '%b\n' "${C_RED}error:${C_RESET} ${*}" >&2; }
dim()   { printf '%b\n' "${C_DIM}${*}${C_RESET}"; }

fail() {
  err "${*}"
  [ -d "$LOG_DIR" ] && printf '[%s] FAILED: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG_FILE" 2>/dev/null
  exit 1
}

# Append a line to the deployment log. Never fails the run.
log_line() {
  mkdir -p "$LOG_DIR" 2>/dev/null || true
  printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG_FILE" 2>/dev/null || true
}

# ============================================================
# Secret masking
# ============================================================

MASKED_SECRETS=()

register_secret() {
  if [ -n "${1:-}" ]; then
    MASKED_SECRETS+=("$1")
  fi
}

# Replace every registered secret with **** in the given text.
mask_text() {
  local text="$1" secret
  for secret in ${MASKED_SECRETS[@]+"${MASKED_SECRETS[@]}"}; do
    [ -n "$secret" ] || continue
    text="${text//"$secret"/****}"
  done
  printf '%s' "$text"
}

# Run a command whose output may contain secrets. Only the label and the
# masked output reach the log; raw arguments are never logged.
run_silent() {
  local label="$1"
  shift
  local out status
  log_line "Running: ${label}"
  out="$("$@" 2>&1)"
  status=$?
  if [ -n "$out" ]; then
    printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
  fi
  if [ "$status" -ne 0 ]; then
    fail "Command failed (${label}). Full output was written to ${LOG_FILE}."
  fi
  return 0
}

# ============================================================
# Privilege helper
# ============================================================

# Run a command as root (directly, or through sudo when not root).
as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo -E "$@"
  fi
}

# ============================================================
# Input layer: flags > env vars > existing .env > TTY prompt > defaults.
# Prompts read /dev/tty only (never stdin), so `curl | bash -s -- install`
# is safe. Without a terminal the script never asks and never fails on
# input: it uses the resolved values and prints them.
# ============================================================

PROMPT_FD=0
CAN_PROMPT=0

init_prompt_io() {
  # Open /dev/tty read-write: prompts write to it and answers are read from it.
  if { exec 3<>/dev/tty; } 2>/dev/null; then
    PROMPT_FD=3
    CAN_PROMPT=1
  else
    CAN_PROMPT=0
  fi
}

prompt_text() {
  # prompt_text <var> <question> [default] [secret]
  local __var="$1" __q="$2" __def="${3:-}" __secret="${4:-}" __ans=""
  printf -v "$__var" '%s' "$__def"
  [ "${NONINTERACTIVE:-0}" -eq 1 ] && return 0
  [ "$CAN_PROMPT" -eq 1 ] || return 0
  if [ "$__secret" = "secret" ]; then
    printf '%b' "${C_CYAN}${__q}${C_RESET}" >&"$PROMPT_FD"
    if IFS= read -rs __ans <&"$PROMPT_FD"; then
      printf '\n' >&"$PROMPT_FD"
      [ -n "$__ans" ] && printf -v "$__var" '%s' "$__ans"
    fi
  else
    if [ -n "$__def" ]; then
      printf '%b' "${C_CYAN}${__q} [${__def}]: ${C_RESET}" >&"$PROMPT_FD"
    else
      printf '%b' "${C_CYAN}${__q}: ${C_RESET}" >&"$PROMPT_FD"
    fi
    if IFS= read -r __ans <&"$PROMPT_FD"; then
      [ -n "$__ans" ] && printf -v "$__var" '%s' "$__ans"
    fi
  fi
  return 0
}

prompt_yes_no() {
  # prompt_yes_no <var> <question> <default: y|n>
  local __var="$1" __q="$2" __def="$3" __ans=""
  if [ "$__def" = "y" ]; then printf -v "$__var" '%s' "y"; else printf -v "$__var" '%s' "n"; fi
  [ "${NONINTERACTIVE:-0}" -eq 1 ] && return 0
  [ "$CAN_PROMPT" -eq 1 ] || return 0
  printf '%b' "${C_CYAN}${__q} [y/n, default ${__def}]: ${C_RESET}" >&"$PROMPT_FD"
  if IFS= read -r __ans <&"$PROMPT_FD"; then
    case "$__ans" in
      y|Y|yes|YES) printf -v "$__var" '%s' "y" ;;
      n|N|no|NO)   printf -v "$__var" '%s' "n" ;;
    esac
  fi
  return 0
}

# First non-empty value among the arguments.
pick_value() {
  local v
  for v in "$@"; do
    [ -n "$v" ] && { printf '%s' "$v"; return 0; }
  done
  return 0
}

# ============================================================
# Version helpers
# ============================================================

# Strip a leading "v" from a release tag: v0.2.0-alpha.31 -> 0.2.0-alpha.31
strip_v() {
  local tag="$1"
  printf '%s' "${tag#v}"
}

# Read the newest release tag (prereleases included, drafts excluded).
fetch_latest_tag() {
  local json tag
  json="$(curl -fsSL --max-time 30 "https://api.github.com/repos/${REPO_SLUG}/releases?per_page=1")" || return 1
  tag="$(printf '%s\n' "$json" | sed -n 's/^[[:space:]]*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  [ -n "$tag" ] || return 1
  printf '%s' "$tag"
}

# Compare semantic-ish versions: returns 0 if $1 > $2.
version_gt() {
  local a="$1" b="$2"
  [ "$a" != "$b" ] || return 1
  local lower
  lower="$(printf '%s\n%s\n' "$a" "$b" | sort -V | head -1)"
  [ "$lower" = "$b" ]
}

# Read the version marker on line 2 of a deploy script.
read_script_version_header() {
  sed -n '2s/^# pluglms-deploy-version: //p' "$1" 2>/dev/null
}

# ============================================================
# .env helpers
# ============================================================

env_get() {
  # env_get <file> <key>
  local file="$1" key="$2"
  grep -m1 "^${key}=" "$file" 2>/dev/null | cut -d= -f2- || true
}

env_set() {
  # env_set <file> <key> <value>
  local file="$1" key="$2" value="$3" tmp
  tmp="$(mktemp)"
  if grep -q "^${key}=" "$file" 2>/dev/null; then
    awk -v k="$key" -v v="$value" 'BEGIN { FS = "=" } $1 == k { print k "=" v; next } { print }' "$file" > "$tmp"
  else
    { cat "$file" 2>/dev/null; printf '%s=%s\n' "$key" "$value"; } > "$tmp"
  fi
  mv "$tmp" "$file"
}

# ============================================================
# Secret generation
# ============================================================

gen_secret() {
  # gen_secret <hex-bytes>
  openssl rand -hex "$1"
}

# ============================================================
# File writers
# ============================================================

# Write the production docker-compose.yml (embedded, no build on server).
write_compose_file() {
  local dir="$1" target
  target="${dir}/docker-compose.yml"
  cat > "$target" <<'COMPOSE_EOF'
name: pluglms

services:
  db:
    image: ${DB_IMAGE}
    restart: unless-stopped
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 10

  migrate:
    image: ${TOOLS_IMAGE}:${IMAGE_TAG}
    depends_on:
      db:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}?schema=public
      SETTINGS_ENCRYPTION_KEY: ${SETTINGS_ENCRYPTION_KEY}
      SUPER_ADMIN_USERNAME: ${SUPER_ADMIN_USERNAME}
      SUPER_ADMIN_PASSWORD_ENCRYPTED: ${SUPER_ADMIN_PASSWORD_ENCRYPTED}
      SUPER_ADMIN_PHONE: ${SUPER_ADMIN_PHONE}
    restart: "no"

  app:
    image: ${APP_IMAGE}:${IMAGE_TAG}
    depends_on:
      db:
        condition: service_healthy
      migrate:
        condition: service_completed_successfully
    restart: unless-stopped
    ports:
      - "${APP_BIND}${APP_PORT}:8080"
    environment:
      NODE_ENV: production
      PORT: "8080"
      HOSTNAME: 0.0.0.0
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}?schema=public
      APP_ORIGIN: ${APP_ORIGIN}
      JWT_ACCESS_SECRET: ${JWT_ACCESS_SECRET}
      JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET}
      SETTINGS_ENCRYPTION_KEY: ${SETTINGS_ENCRYPTION_KEY}
      OTP_PEPPER: ${OTP_PEPPER}
      SUPER_ADMIN_USERNAME: ${SUPER_ADMIN_USERNAME}
      SUPER_ADMIN_PHONE: ${SUPER_ADMIN_PHONE}
      SMS_PROVIDER: ${SMS_PROVIDER}
      KAVENEGAR_API_KEY: ${KAVENEGAR_API_KEY}
      KAVENEGAR_SENDER: ${KAVENEGAR_SENDER}
      ALLOW_CONSOLE_SMS: ${ALLOW_CONSOLE_SMS}
      PLUGNMEET_BASE_URL: ${PLUGNMEET_BASE_URL:-}
      PLUGNMEET_API_KEY: ${PLUGNMEET_API_KEY:-}
      PLUGNMEET_API_SECRET: ${PLUGNMEET_API_SECRET:-}
      JOIN_LINK_TTL_HOURS: ${JOIN_LINK_TTL_HOURS}
      MAINTENANCE_ENABLED: ${MAINTENANCE_ENABLED:-true}
      MAINTENANCE_INTERVAL_HOURS: ${MAINTENANCE_INTERVAL_HOURS:-6}
      MAINTENANCE_DRY_RUN: ${MAINTENANCE_DRY_RUN:-false}
      EXAM_ATTEMPT_RETENTION_DAYS: ${EXAM_ATTEMPT_RETENTION_DAYS:-}

volumes:
  db-data:
COMPOSE_EOF
  chmod 600 "$target"
}

# Ensure the .env exists and every required key is present.
write_env_file() {
  local dir="$1" target
  target="${dir}/.env"
  mkdir -p "$dir"

  if [ ! -f "$target" ]; then
    cat > "$target" <<ENV_EOF
# PlugLMS deployment configuration
# Generated by pluglms-deploy v${SCRIPT_VERSION}. Keep this file private.

IMAGE_TAG=latest
DB_IMAGE=${DB_IMAGE}
TOOLS_IMAGE=${TOOLS_IMAGE}
APP_IMAGE=${APP_IMAGE}

POSTGRES_USER=pluglms
POSTGRES_DB=pluglms
POSTGRES_PASSWORD=$(gen_secret 24)

APP_BIND=
APP_PORT=${DEFAULT_PORT}
APP_ORIGIN=http://localhost:${DEFAULT_PORT}

JWT_ACCESS_SECRET=$(gen_secret 32)
JWT_REFRESH_SECRET=$(gen_secret 32)
SETTINGS_ENCRYPTION_KEY=$(gen_secret 32)
OTP_PEPPER=$(gen_secret 24)

SUPER_ADMIN_USERNAME=${DEFAULT_USER}
SUPER_ADMIN_PASSWORD_ENCRYPTED=
SUPER_ADMIN_PHONE=

SMS_PROVIDER=console
KAVENEGAR_API_KEY=
KAVENEGAR_SENDER=
ALLOW_CONSOLE_SMS=true

PLUGNMEET_BASE_URL=
PLUGNMEET_API_KEY=
PLUGNMEET_API_SECRET=

JOIN_LINK_TTL_HOURS=72

MAINTENANCE_ENABLED=true
MAINTENANCE_INTERVAL_HOURS=6
MAINTENANCE_DRY_RUN=false
EXAM_ATTEMPT_RETENTION_DAYS=
ENV_EOF
    chmod 600 "$target"
  else
    # Fill in missing keys on upgrade; rotate a secret that is still the
    # sample placeholder from .env.example (the app refuses to start with
    # it) or too short for the app's rules. POSTGRES_PASSWORD is never
    # rotated: the database volume was initialized with it.
    local key val reset
    for key in IMAGE_TAG DB_IMAGE TOOLS_IMAGE APP_IMAGE POSTGRES_USER POSTGRES_DB POSTGRES_PASSWORD \
               APP_BIND APP_PORT APP_ORIGIN \
               JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER \
               SUPER_ADMIN_USERNAME SUPER_ADMIN_PASSWORD_ENCRYPTED SUPER_ADMIN_PHONE \
               SMS_PROVIDER KAVENEGAR_API_KEY KAVENEGAR_SENDER \
               ALLOW_CONSOLE_SMS JOIN_LINK_TTL_HOURS \
               PLUGNMEET_BASE_URL PLUGNMEET_API_KEY PLUGNMEET_API_SECRET \
               MAINTENANCE_ENABLED MAINTENANCE_INTERVAL_HOURS MAINTENANCE_DRY_RUN \
               EXAM_ATTEMPT_RETENTION_DAYS; do
      val="$(env_get "$target" "$key")"
      reset=0
      case "$val" in ""|CHANGE_ME*) reset=1 ;; esac
      case "$key" in
        POSTGRES_PASSWORD) reset=0; [ -z "$val" ] && reset=1 ;;
        JWT_ACCESS_SECRET|JWT_REFRESH_SECRET) [ "${#val}" -lt 32 ] && reset=1 ;;
        OTP_PEPPER) [ "${#val}" -lt 16 ] && reset=1 ;;
        SETTINGS_ENCRYPTION_KEY)
          # The key decrypts the stored super-admin password; rotating it
          # while a password is stored would break the seed and the login.
          if [ -n "$(env_get "$target" "SUPER_ADMIN_PASSWORD_ENCRYPTED")" ]; then
            reset=0
            warn "Keeping SETTINGS_ENCRYPTION_KEY: the stored super-admin password is encrypted with it."
          else
            [ "${#val}" -ne 32 ] && [ "${#val}" -ne 64 ] && reset=1
          fi ;;
      esac
      if [ "$reset" -eq 1 ]; then
        case "$key" in
          DB_IMAGE) env_set "$target" "$key" "$DB_IMAGE" ;;
          TOOLS_IMAGE) env_set "$target" "$key" "$TOOLS_IMAGE" ;;
          APP_IMAGE) env_set "$target" "$key" "$APP_IMAGE" ;;
          POSTGRES_PASSWORD|JWT_ACCESS_SECRET|JWT_REFRESH_SECRET|SETTINGS_ENCRYPTION_KEY) env_set "$target" "$key" "$(gen_secret 32)" ;;
          OTP_PEPPER) env_set "$target" "$key" "$(gen_secret 24)" ;;
          SUPER_ADMIN_USERNAME) env_set "$target" "$key" "$DEFAULT_USER" ;;
          SMS_PROVIDER) env_set "$target" "$key" "console" ;;
          ALLOW_CONSOLE_SMS) env_set "$target" "$key" "true" ;;
          JOIN_LINK_TTL_HOURS) env_set "$target" "$key" "72" ;;
          APP_PORT) env_set "$target" "$key" "$DEFAULT_PORT" ;;
          APP_ORIGIN)
            local origin_port
            origin_port="$(env_get "$target" "APP_PORT")"
            env_set "$target" "$key" "http://localhost:${origin_port:-$DEFAULT_PORT}" ;;
          MAINTENANCE_ENABLED) env_set "$target" "$key" "true" ;;
          MAINTENANCE_INTERVAL_HOURS) env_set "$target" "$key" "6" ;;
          MAINTENANCE_DRY_RUN) env_set "$target" "$key" "false" ;;
          EXAM_ATTEMPT_RETENTION_DAYS) env_set "$target" "$key" "" ;;
        esac
      fi
    done
  fi

  # The application validates several settings at startup and refuses to
  # boot on a production server when they are wrong. Repair such values
  # here, so an upgrade produces a configuration the app can start with.
  normalize_boot_env "$target"
}

# Repair .env values that would stop the application from booting:
# - the console SMS driver is refused in production without the explicit
#   ALLOW_CONSOLE_SMS=true opt-in (old .env files hold false),
# - an unknown SMS provider name or an unusable boolean is a hard error,
# - JOIN_LINK_TTL_HOURS must be a whole number of hours between 1 and 720,
# - APP_ORIGIN must be an absolute http(s) URL,
# - MAINTENANCE_ENABLED / MAINTENANCE_DRY_RUN accept only true or false.
normalize_boot_env() {
  local target="$1" provider allow ttl origin port_now
  port_now="$(env_get "$target" "APP_PORT")"
  port_now="${port_now:-$DEFAULT_PORT}"

  provider="$(env_get "$target" "SMS_PROVIDER")"
  provider="$(printf '%s' "$provider" | tr '[:upper:]' '[:lower:]')"
  case "$provider" in
    console|kavenegar) : ;;
    *)
      if [ -n "$provider" ]; then
        warn "SMS_PROVIDER '${provider}' is not a supported provider; using 'console'."
        env_set "$target" "SMS_PROVIDER" "console"
      fi
      provider="console"
      ;;
  esac

  allow="$(env_get "$target" "ALLOW_CONSOLE_SMS")"
  allow="$(printf '%s' "$allow" | tr '[:upper:]' '[:lower:]')"
  case "$allow" in
    true|false) : ;;
    *)
      if [ -n "$allow" ]; then
        warn "ALLOW_CONSOLE_SMS '${allow}' is not true or false; using 'false'."
        env_set "$target" "ALLOW_CONSOLE_SMS" "false"
      fi
      allow="false"
      ;;
  esac

  if [ "$provider" = "console" ] && [ "$allow" != "true" ]; then
    warn "ALLOW_CONSOLE_SMS is not true while the SMS provider is console: the app would refuse to start. Setting it to true."
    warn "One-time codes are written to the server log until Kavenegar is configured in the super-admin panel."
    env_set "$target" "ALLOW_CONSOLE_SMS" "true"
  fi
  if [ "$provider" = "kavenegar" ] && [ -z "$(env_get "$target" "KAVENEGAR_API_KEY")" ]; then
    warn "SMS_PROVIDER=kavenegar without KAVENEGAR_API_KEY: SMS sending fails until the key is set here or in the super-admin panel."
  fi

  ttl="$(env_get "$target" "JOIN_LINK_TTL_HOURS")"
  case "$ttl" in
    ''|*[!0-9]*)
      if [ -n "$ttl" ]; then
        warn "JOIN_LINK_TTL_HOURS '${ttl}' is not a whole number of hours; using 72."
        env_set "$target" "JOIN_LINK_TTL_HOURS" "72"
      fi
      ;;
    *)
      if [ "$((10#$ttl))" -lt 1 ] || [ "$((10#$ttl))" -gt 720 ]; then
        warn "JOIN_LINK_TTL_HOURS '${ttl}' is out of range (1-720 hours); using 72."
        env_set "$target" "JOIN_LINK_TTL_HOURS" "72"
      fi
      ;;
  esac

  origin="$(env_get "$target" "APP_ORIGIN")"
  case "$origin" in
    http://*|https://*) : ;;
    *)
      if [ -n "$origin" ]; then
        warn "APP_ORIGIN '${origin}' is not an absolute http(s) URL; using http://localhost:${port_now}."
      fi
      env_set "$target" "APP_ORIGIN" "http://localhost:${port_now}"
      ;;
  esac

  allow="$(env_get "$target" "MAINTENANCE_ENABLED")"
  allow="$(printf '%s' "$allow" | tr '[:upper:]' '[:lower:]')"
  case "$allow" in
    true|false|'') : ;;
    *)
      warn "MAINTENANCE_ENABLED '${allow}' is not true or false; using 'true'."
      env_set "$target" "MAINTENANCE_ENABLED" "true"
      ;;
  esac

  allow="$(env_get "$target" "MAINTENANCE_DRY_RUN")"
  allow="$(printf '%s' "$allow" | tr '[:upper:]' '[:lower:]')"
  case "$allow" in
    true|false|'') : ;;
    *)
      warn "MAINTENANCE_DRY_RUN '${allow}' is not true or false; using 'false'."
      env_set "$target" "MAINTENANCE_DRY_RUN" "false"
      ;;
  esac
}

# ============================================================
# Docker Compose helpers
# ============================================================

compose() {
  as_root docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

wait_healthy() {
  local port="$1" tries="${2:-40}" i=1 url code=""
  url="http://127.0.0.1:${port}/api/health"
  info "Waiting for the app to become healthy at ${url} ..."
  while [ "$i" -le "$tries" ]; do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$url" || true)"
    if [ "$code" = "200" ]; then
      info "App is healthy."
      return 0
    fi
    sleep 3
    i=$((i + 1))
  done
  warn "App did not answer /api/health after $((tries * 3)) seconds. Check: pluglms-deploy logs"
  dump_diagnostics
  return 1
}

# After a failed health wait, collect the container state and the recent app
# and migrate logs: the full masked output goes to the deploy log and the
# clearest error lines are printed, so the cause is visible at once.
dump_diagnostics() {
  info "Collecting diagnostics ..."
  local state out reason
  state="$(compose ps -a 2>&1 || true)"
  log_line "Container state after the failed health wait:"
  printf '%s\n' "$(mask_text "$state")" >> "$LOG_FILE" 2>/dev/null || true
  out="$(compose logs --tail=60 app migrate 2>&1 || true)"
  log_line "Recent app and migrate logs:"
  printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
  reason="$(printf '%s\n' "$out" | grep -iE 'error|fatal|econnrefused|eaddrinuse|invalid|denied|failed|cannot' | tail -n 1)"
  if [ -n "$reason" ]; then
    err "The app log says: $(mask_text "$reason")"
  else
    err "No clear error in the app logs. Read them with: pluglms-deploy logs"
  fi
}

# ============================================================
# Preflight
# ============================================================

preflight_root() {
  if [ "$(id -u)" -ne 0 ] && ! sudo -n true 2>/dev/null; then
    info "This script needs root rights. Asking for the sudo password ..."
    sudo -v || fail "sudo is required."
  fi
}

preflight_docker() {
  if as_root docker info >/dev/null 2>&1; then
    return 0
  fi
  info "Docker is missing. Installing Docker (get.docker.com) ..."
  run_silent "install docker" bash -c "curl -fsSL https://get.docker.com | sh"
  as_root systemctl enable --now docker >/dev/null 2>&1 || true
  as_root docker info >/dev/null 2>&1 || fail "Docker installation failed."
  info "Docker installed."
}

# ============================================================
# Install
# ============================================================

# The tools image rejects anything shorter; validate here so the user is
# asked again instead of the install dying half-way.
validate_admin_password() {
  local pw="$1"
  if [ "${#pw}" -lt 12 ]; then
    err "The super-admin password must be at least 12 characters (yours: ${#pw})."
    return 1
  fi
  return 0
}

encrypt_super_admin_password() {
  local pw="$1" out enc reason
  info "Encrypting the super-admin password (never stored in plain text) ..."
  out="$(compose run --rm --entrypoint node -e "NEW_SUPER_ADMIN_PASSWORD=${pw}" migrate scripts/rotate-super-admin-password.js --encrypt-only 2>&1)" || {
    printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
    reason="$(printf '%s\n' "$out" | tail -n 1)"
    fail "Password encryption failed: ${reason:-unknown error}. The install stopped so no plain password is stored. Full output: ${LOG_FILE}"
  }
  enc="$(printf '%s\n' "$out" | sed -n 's/^ENCRYPTED=//p' | head -1)"
  if [ -z "$enc" ]; then
    printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
    fail "Password encryption produced no payload. The install stopped so no plain password is stored."
  fi
  env_set "$ENV_FILE" "SUPER_ADMIN_PASSWORD_ENCRYPTED" "$enc"
  register_secret "$enc"
  info "Password encrypted and saved."
}

install_usage() {
  cat <<'IUSAGE_EOF'
Usage: pluglms-deploy install [options]

Options:
  --yes               No questions; use flags, env vars, existing config, defaults
  --port N            HTTP port                    (env PLUGLMS_PORT, default 8080)
  --domain NAME       Public domain; empty = none  (env PLUGLMS_DOMAIN)
  --https/--no-https  Force TLS for the domain     (env PLUGLMS_HTTPS=y|n, default y)
  --cert-email ADDR   Let's Encrypt email          (env PLUGLMS_CERT_EMAIL)
  --admin-user NAME   Super-admin username         (env PLUGLMS_ADMIN_USER, default superadmin)
  --admin-phone NUM   Super-admin phone            (env PLUGLMS_ADMIN_PHONE)
  --admin-password PW Super-admin password, min 12 chars; empty = generate one
                      (env PLUGLMS_ADMIN_PASSWORD)
  -h, --help          Show this help

Without a terminal the install never asks: it uses the flags, environment
variables, the existing /opt/pluglms/.env and then the defaults, and prints
the chosen configuration.
IUSAGE_EOF
}

cmd_install() {
  NONINTERACTIVE="${NONINTERACTIVE:-0}"
  FLAG_PORT="" FLAG_DOMAIN="" FLAG_HTTPS="" FLAG_ADMIN_USER="" FLAG_ADMIN_PHONE="" FLAG_CERT_EMAIL="" FLAG_ADMIN_PASSWORD=""

  local arg
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes|-y)         NONINTERACTIVE=1 ;;
      -h|--help)        install_usage; return 0 ;;
      --port)           FLAG_PORT="${2:-}"; shift ;;
      --port=*)         FLAG_PORT="${1#*=}" ;;
      --domain)         FLAG_DOMAIN="${2:-}"; shift ;;
      --domain=*)       FLAG_DOMAIN="${1#*=}" ;;
      --https)          FLAG_HTTPS="y" ;;
      --no-https)       FLAG_HTTPS="n" ;;
      --cert-email)     FLAG_CERT_EMAIL="${2:-}"; shift ;;
      --cert-email=*)   FLAG_CERT_EMAIL="${1#*=}" ;;
      --admin-user)     FLAG_ADMIN_USER="${2:-}"; shift ;;
      --admin-user=*)   FLAG_ADMIN_USER="${1#*=}" ;;
      --admin-phone)    FLAG_ADMIN_PHONE="${2:-}"; shift ;;
      --admin-phone=*)  FLAG_ADMIN_PHONE="${1#*=}" ;;
      --admin-password) FLAG_ADMIN_PASSWORD="${2:-}"; shift ;;
      --admin-password=*) FLAG_ADMIN_PASSWORD="${1#*=}" ;;
      *)                err "Unknown option: $1"; install_usage >&2; return 1 ;;
    esac
    shift
  done

  preflight_root
  mkdir -p "$INSTALL_DIR" "$LOG_DIR"
  log_line "install start (v${SCRIPT_VERSION})"
  init_prompt_io

  # Configuration order: flag > env var > existing .env > default.
  local port domain https admin_user admin_phone cert_email admin_pw pw_generated=0
  port="$(pick_value "$FLAG_PORT" "${PLUGLMS_PORT:-}" "$(env_get "$ENV_FILE" "APP_PORT")" "$DEFAULT_PORT")"
  domain="$(pick_value "$FLAG_DOMAIN" "${PLUGLMS_DOMAIN:-}" "$(env_get "$ENV_FILE" "APP_DOMAIN")" "")"
  admin_user="$(pick_value "$FLAG_ADMIN_USER" "${PLUGLMS_ADMIN_USER:-}" "$(env_get "$ENV_FILE" "SUPER_ADMIN_USERNAME")" "$DEFAULT_USER")"
  admin_phone="$(pick_value "$FLAG_ADMIN_PHONE" "${PLUGLMS_ADMIN_PHONE:-}" "$(env_get "$ENV_FILE" "SUPER_ADMIN_PHONE")" "")"
  cert_email="$(pick_value "$FLAG_CERT_EMAIL" "${PLUGLMS_CERT_EMAIL:-}" "")"
  admin_pw="$(pick_value "$FLAG_ADMIN_PASSWORD" "${PLUGLMS_ADMIN_PASSWORD:-}")"
  https="${FLAG_HTTPS:-${PLUGLMS_HTTPS:-$(env_get "$ENV_FILE" "APP_TLS")}}"
  if [ -z "$https" ]; then
    if [ -n "$domain" ]; then https="y"; else https="n"; fi
  fi
  if [ -z "$domain" ] && [ "$https" = "y" ]; then
    warn "HTTPS needs a domain. Turning HTTPS off."
    https="n"
  fi

  if [ "$NONINTERACTIVE" -eq 1 ]; then
    info "Non-interactive install."
  elif [ "$CAN_PROMPT" -eq 1 ]; then
    echo ""
    dim "PlugLMS installer v${SCRIPT_VERSION} — press Enter to accept the value in [brackets]."
    echo ""
    prompt_text port "HTTP port for the app" "$port"
    prompt_text domain "Public domain (empty = none, uses http://SERVER_IP:port)" "$domain"
    if [ -n "$domain" ]; then
      prompt_yes_no https "Set up HTTPS with certbot for ${domain}?" "$https"
      if [ "$https" = "y" ]; then
        prompt_text cert_email "Email for Let's Encrypt (empty = register without email)" "$cert_email"
      else
        cert_email=""
      fi
    else
      https="n"
      cert_email=""
    fi
    prompt_text admin_user "Super-admin username" "$admin_user"
    prompt_text admin_phone "Super-admin phone (optional, for SMS login)" "$admin_phone"
    while [ -z "$admin_pw" ]; do
      prompt_text admin_pw "Super-admin password (min 12 chars; empty = keep/generate a strong one)" "" secret
      if [ -n "$admin_pw" ] && ! validate_admin_password "$admin_pw"; then
        admin_pw=""
      fi
    done
    echo ""
  else
    info "No terminal detected. Continuing without questions."
    dim "Change values with flags (--port/--domain/...) or env vars (PLUGLMS_PORT, ...). See: install --help"
  fi

  info "Configuration: port=${port} domain=${domain:-none} https=${https} admin=${admin_user}"

  local origin app_bind="" has_pw
  has_pw="$(env_get "$ENV_FILE" "SUPER_ADMIN_PASSWORD_ENCRYPTED")"
  if [ -z "$admin_pw" ] && [ -n "$has_pw" ]; then
    admin_pw=""   # A password is already set; keep it so installs are repeatable.
  elif [ -z "$admin_pw" ]; then
    admin_pw="$(gen_secret 12)"
    pw_generated=1
  fi
  if [ -n "$admin_pw" ] && ! validate_admin_password "$admin_pw"; then
    fail "Pass a longer password: install --admin-password '...' (min 12 characters)."
  fi

  # Derived values
  case "$port" in ''|*[!0-9]*) fail "Port must be a number (got: ${port})." ;; esac
  if [ -n "$domain" ] && [ "$https" = "y" ]; then
    origin="https://${domain}"
    app_bind="127.0.0.1:"
  elif [ -n "$domain" ]; then
    origin="http://${domain}"
    app_bind="0.0.0.0:"
  else
    local ip=""
    ip="$(curl -4s --max-time 5 https://api.ipify.org || true)"
    [ -n "$ip" ] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
    [ -n "$ip" ] || ip="127.0.0.1"
    origin="http://${ip}:${port}"
    app_bind="0.0.0.0:"
    warn "No domain given. APP_ORIGIN is ${origin}. Edit ${ENV_FILE} later if it changes."
  fi

  info "Writing configuration in ${INSTALL_DIR} ..."
  write_compose_file "$INSTALL_DIR"
  write_env_file "$INSTALL_DIR"
  env_set "$ENV_FILE" "APP_PORT" "$port"
  env_set "$ENV_FILE" "APP_ORIGIN" "$origin"
  env_set "$ENV_FILE" "APP_BIND" "$app_bind"
  env_set "$ENV_FILE" "APP_DOMAIN" "$domain"
  env_set "$ENV_FILE" "APP_TLS" "$https"
  env_set "$ENV_FILE" "SUPER_ADMIN_USERNAME" "$admin_user"
  env_set "$ENV_FILE" "SUPER_ADMIN_PHONE" "$admin_phone"

  # Secrets in .env must never leak into logs.
  register_secret "$(env_get "$ENV_FILE" "POSTGRES_PASSWORD")"
  register_secret "$(env_get "$ENV_FILE" "JWT_ACCESS_SECRET")"
  register_secret "$(env_get "$ENV_FILE" "JWT_REFRESH_SECRET")"
  register_secret "$(env_get "$ENV_FILE" "SETTINGS_ENCRYPTION_KEY")"
  register_secret "$(env_get "$ENV_FILE" "OTP_PEPPER")"
  [ -n "$admin_pw" ] && register_secret "$admin_pw"

  preflight_docker

  # Pin the image tag to the newest release before pulling, so the app and
  # the tools (migrate) image always come from the same release.
  local rel_tag
  rel_tag="$(fetch_latest_tag 2>/dev/null || true)"
  [ -n "$rel_tag" ] && env_set "$ENV_FILE" "IMAGE_TAG" "$(strip_v "$rel_tag")"

  info "Pulling images (this can take a few minutes) ..."
  run_silent "docker compose pull" compose pull db migrate app

  if [ -n "$admin_pw" ]; then
    encrypt_super_admin_password "$admin_pw"
  else
    info "Existing super-admin password kept."
  fi

  info "Starting PlugLMS ..."
  run_silent "docker compose up -d" compose up -d

  local healthy=0
  wait_healthy "$port" || healthy=1

  if [ -n "$domain" ] && [ "$https" = "y" ]; then
    if ! setup_tls "$domain" "$cert_email" "$port"; then
      # With TLS failed the app is bound to 127.0.0.1 only and would be
      # unreachable from outside: open it on 0.0.0.0 so HTTP still works.
      warn "HTTPS setup failed. Falling back to plain HTTP on port ${port}."
      env_set "$ENV_FILE" "APP_BIND" "0.0.0.0:"
      run_silent "docker compose up -d (HTTP fallback)" compose up -d
    fi
  fi

  install_global_command

  if [ "$healthy" -ne 0 ]; then
    err "The app is not healthy yet, so the installation is NOT complete."
    err "The reason is in the app logs: run pluglms-deploy logs"
    err "Fix the problem (most often a value in ${ENV_FILE}) and run: pluglms-deploy update"
    log_line "install finished UNHEALTHY"
    return 1
  fi

  if [ "$pw_generated" -eq 1 ]; then
    print_success_frame "$admin_pw" "$port" "$origin"
  elif [ -n "$admin_pw" ]; then
    print_success_frame "" "$port" "$origin" "the one you chose — not repeated here"
  else
    print_success_frame "" "$port" "$origin"
  fi
  log_line "install done"
}

setup_tls() {
  local domain="$1" email="$2" port="${3:-80}"
  local email_args=()
  info "Setting up nginx and HTTPS for ${domain} ..."
  export DEBIAN_FRONTEND=noninteractive
  run_silent "install nginx+certbot" as_root bash -c "apt-get update -qq && apt-get install -y -qq nginx certbot python3-certbot-nginx"
  as_root bash -c "cat > /etc/nginx/sites-available/pluglms <<'NGINX_EOF'
server {
    listen 80;
    server_name ${domain};

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \"upgrade\";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGINX_EOF"
  as_root ln -sf /etc/nginx/sites-available/pluglms /etc/nginx/sites-enabled/pluglms
  as_root rm -f /etc/nginx/sites-enabled/default
  as_root nginx -t || return 1
  as_root systemctl reload nginx || as_root systemctl restart nginx || return 1
  if [ -n "$email" ]; then
    email_args=(-m "$email" --no-eff-email)
  else
    email_args=(--register-unsafely-without-email)
  fi
  run_silent "certbot" as_root certbot --nginx -d "$domain" --non-interactive --agree-tos "${email_args[@]}"
  info "HTTPS is set up for https://${domain}"
}

# ============================================================
# Update
# ============================================================

cmd_update() {
  [ -f "$ENV_FILE" ] || fail "PlugLMS is not installed here (${ENV_FILE} missing). Run: pluglms-deploy install"
  preflight_root
  # Heal the configuration too: fill missing keys and repair values that
  # would stop the app from booting (same rules as install).
  write_env_file "$INSTALL_DIR"
  log_line "update start (v${SCRIPT_VERSION})"

  local current_tag latest_tag
  current_tag="$(env_get "$ENV_FILE" "IMAGE_TAG")"
  current_tag="${current_tag:-latest}"
  info "Current tag: ${current_tag}"

  info "Looking up the newest release ..."
  latest_tag="$(fetch_latest_tag || true)"
  if [ -z "$latest_tag" ]; then
    warn "Could not reach the GitHub API. Keeping the current tag."
  else
    local target
    target="$(strip_v "$latest_tag")"
    if version_gt "$target" "$current_tag" || [ "$current_tag" = "latest" ]; then
      info "Updating to ${target} ..."
      env_set "$ENV_FILE" "IMAGE_TAG" "$target"
    else
      info "Already on the newest release (${current_tag}). Nothing to update."
      return 0
    fi
  fi

  make_backup "pre-update" || warn "Backup failed; continuing with the update."

  info "Pulling the new image ..."
  run_silent "docker compose pull" compose pull app
  info "Restarting with the new image ..."
  run_silent "docker compose up -d" compose up -d

  local port
  port="$(env_get "$ENV_FILE" "APP_PORT")"
  port="${port:-${DEFAULT_PORT}}"
  if ! wait_healthy "$port"; then
    err "The new image is running but the app is not healthy yet."
    err "The reason is in the app logs: run pluglms-deploy logs"
    log_line "update finished UNHEALTHY"
    return 1
  fi

  as_root docker image prune -f >/dev/null 2>&1 || true
  info "Update done. Running tag: $(env_get "$ENV_FILE" "IMAGE_TAG")"
  log_line "update done"
}

# ============================================================
# Backup / restore helpers
# ============================================================

make_backup() {
  local label="${1:-manual}" file
  [ -f "$ENV_FILE" ] || fail "No installation found (${ENV_FILE} missing)."
  mkdir -p "$BACKUP_DIR"
  file="${BACKUP_DIR}/pluglms-db-$(date +%Y%m%d-%H%M%S)-${label}.sql.gz"
  local pg_user pg_db
  pg_user="$(env_get "$ENV_FILE" "POSTGRES_USER")"
  pg_db="$(env_get "$ENV_FILE" "POSTGRES_DB")"
  info "Backing up the database to ${file} ..."
  compose exec -T db pg_dump -U "$pg_user" "$pg_db" | gzip > "$file" \
    || fail "Backup failed (pg_dump)."
  chmod 600 "$file"
  info "Backup done."
}

# ============================================================
# Small commands
# ============================================================

cmd_status() {
  [ -f "$ENV_FILE" ] || fail "PlugLMS is not installed here."
  info "PlugLMS status"
  dim "  Install dir : ${INSTALL_DIR}"
  dim "  Config      : ${ENV_FILE}"
  dim "  Image tag   : $(env_get "$ENV_FILE" "IMAGE_TAG")"
  dim "  Origin      : $(env_get "$ENV_FILE" "APP_ORIGIN")"
  echo ""
  compose ps
  echo ""
  local port
  port="$(env_get "$ENV_FILE" "APP_PORT")"
  if curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${port}/api/health" | grep -q 200; then
    info "Health check: OK"
  else
    warn "Health check: NOT responding. Try: pluglms-deploy logs"
  fi
}

cmd_logs() {
  [ -f "$COMPOSE_FILE" ] || fail "PlugLMS is not installed here."
  compose logs -f --tail=100 app
}

cmd_restart() {
  [ -f "$COMPOSE_FILE" ] || fail "PlugLMS is not installed here."
  info "Restarting PlugLMS ..."
  run_silent "docker compose restart" compose restart
  info "Restarted."
}

cmd_backup() {
  preflight_root
  make_backup "manual"
}

cmd_remove() {
  local arg
  for arg in "$@"; do
    case "$arg" in
      --yes|-y) NONINTERACTIVE=1 ;;
      *)        err "Unknown option: $arg (use: pluglms-deploy remove --yes)"; return 1 ;;
    esac
  done
  preflight_root
  [ -f "$ENV_FILE" ] || fail "PlugLMS is not installed here."
  local answer="n"
  if [ "${NONINTERACTIVE:-0}" -eq 1 ]; then
    answer="y"
  else
    init_prompt_io
    if [ "$CAN_PROMPT" -eq 1 ]; then
      prompt_yes_no answer "This DELETES all PlugLMS data (database volume included). Continue?" "n"
    else
      fail "Removal deletes all data, so confirm it in a terminal or run: pluglms-deploy remove --yes"
    fi
  fi
  [ "$answer" = "y" ] || { info "Aborted. Nothing was removed."; return 0; }
  info "Stopping and removing containers and data ..."
  run_silent "docker compose down -v" compose down -v --remove-orphans
  as_root rm -f /etc/nginx/sites-enabled/pluglms /etc/nginx/sites-available/pluglms
  if as_root nginx -t >/dev/null 2>&1; then
    as_root systemctl reload nginx >/dev/null 2>&1 || true
  fi
  as_root rm -rf "$INSTALL_DIR"
  as_root rm -f "$GLOBAL_CMD"
  info "PlugLMS was removed from this server."
}

# ============================================================
# Self-update (update this script itself)
# ============================================================

install_global_command() {
  # Refresh the on-disk copy when it differs ("$0" -ef is the same-file test),
  # so a re-run of the one-liner always replaces the old script. When the
  # script is piped (curl | bash), "$0" is "bash" and not a file: download a
  # fresh copy from the repo, so ${SELF_PATH} really exists for the wrapper.
  if [ -f "$0" ]; then
    if [ ! -f "$SELF_PATH" ] || ! [ "$0" -ef "$SELF_PATH" ]; then
      as_root cp "$0" "$SELF_PATH" || return 0
    fi
  elif [ ! -f "$SELF_PATH" ] || [ "$(read_script_version_header "$SELF_PATH" 2>/dev/null || true)" != "$SCRIPT_VERSION" ]; then
    local tmp
    tmp="$(mktemp)"
    if curl -fsSL "$RAW_URL" -o "$tmp" 2>/dev/null && bash -n "$tmp" 2>/dev/null; then
      mkdir -p "$INSTALL_DIR"
      as_root cp "$tmp" "$SELF_PATH" || true
    fi
    rm -f "$tmp"
  fi
  if [ ! -f "$SELF_PATH" ]; then
    warn "Could not place the script at ${SELF_PATH}; the global command was not installed."
    warn "Save the script to a file and run: sudo bash <file> self-update"
    return 0
  fi
  as_root chmod +x "$SELF_PATH" 2>/dev/null || true
  as_root bash -c "cat > ${GLOBAL_CMD} <<'CMD_EOF'
#!/usr/bin/env bash
exec bash ${SELF_PATH} \"\$@\"
CMD_EOF"
  as_root chmod +x "$GLOBAL_CMD" 2>/dev/null || true
  info "Installed the global command: ${GLOBAL_CMD}"
}

cmd_self_update() {
  preflight_root
  info "Downloading the newest pluglms-deploy ..."
  local tmp
  tmp="$(mktemp)"
  curl -fsSL "$RAW_URL" -o "$tmp" || fail "Could not download ${RAW_URL}"
  local new_version
  new_version="$(read_script_version_header "$tmp")"
  [ -n "$new_version" ] || fail "The downloaded file has no version marker. Aborting."
  bash -n "$tmp" || fail "The downloaded script is not valid bash. Aborting."
  local cur_on_disk="none"
  [ -f "$SELF_PATH" ] && cur_on_disk="$(read_script_version_header "$SELF_PATH" || echo none)"
  mkdir -p "$INSTALL_DIR"
  as_root cp "$tmp" "$SELF_PATH" || fail "Could not write ${SELF_PATH}."
  as_root chmod +x "$SELF_PATH"
  rm -f "$tmp"
  install_global_command
  info "pluglms-deploy updated: ${cur_on_disk} -> ${new_version}"
}

# ============================================================
# Menu / usage
# ============================================================

print_success_frame() {
  local pw="$1" port="$2" origin="$3" pw_note="${4:-}"
  echo ""
  printf '%b\n' "${C_GREEN}${C_BOLD}+------------------------------------------------------+${C_RESET}"
  printf '%b\n' "${C_GREEN}${C_BOLD}|            PlugLMS installed successfully            |${C_RESET}"
  printf '%b\n' "${C_GREEN}${C_BOLD}+------------------------------------------------------+${C_RESET}"
  printf '%b\n' "  Address : ${C_BOLD}${origin}${C_RESET}"
  printf '%b\n' "  User    : ${C_BOLD}$(env_get "$ENV_FILE" "SUPER_ADMIN_USERNAME")${C_RESET}"
  if [ -n "$pw" ]; then
    printf '%b\n' "  Password: ${C_BOLD}${pw}${C_RESET}  ${C_YELLOW}(shown once — save it now)${C_RESET}"
  elif [ -n "$pw_note" ]; then
    printf '%b\n' "  Password: ${C_BOLD}(${pw_note})${C_RESET}"
  else
    printf '%b\n' "  Password: ${C_BOLD}(unchanged — kept from the previous install)${C_RESET}"
  fi
  printf '%b\n' "  Config  : ${ENV_FILE}"
  echo ""
  printf '%b\n' "  Later: ${C_BOLD}pluglms-deploy update${C_RESET}   |  status / logs / backup"
  echo ""
}

usage() {
  cat <<'USAGE_EOF'
pluglms-deploy — install and update PlugLMS on a server (Docker Compose)

Usage:
  pluglms-deploy install [options]   Install PlugLMS; works with or without a terminal
                                     (options: pluglms-deploy install --help)
  pluglms-deploy update            Update to the newest release
  pluglms-deploy status            Show containers and health
  pluglms-deploy logs              Follow app logs
  pluglms-deploy backup            Dump the database to /opt/pluglms/backups
  pluglms-deploy restart           Restart the app
  pluglms-deploy remove            Remove PlugLMS and its data
  pluglms-deploy self-update       Update this deploy script itself
  pluglms-deploy menu              Interactive menu
  pluglms-deploy --version         Print the deploy script version

One-line install (works over plain SSH, in panels and in CI):
  curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh | bash -s -- install
  curl -fsSL https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main/scripts/deploy.sh | bash -s -- install --yes

Docs: docs/DEPLOY.md in the repository.
USAGE_EOF
}

menu() {
  init_prompt_io
  if [ "$CAN_PROMPT" -ne 1 ]; then
    err "The menu needs a terminal. Use a command instead, for example: pluglms-deploy install"
    return 1
  fi
  while true; do
    echo ""
    printf '%b\n' "${C_BOLD}PlugLMS deploy v${SCRIPT_VERSION}${C_RESET}"
    echo " 1) Install PlugLMS"
    echo " 2) Update PlugLMS"
    echo " 3) Status"
    echo " 4) Logs (Ctrl+C to stop)"
    echo " 5) Backup database"
    echo " 6) Restart"
    echo " 7) Update this deploy script"
    echo " 8) Exit"
    local choice=""
    printf '%b' "${C_CYAN}Choose [1-8]: ${C_RESET}" >&"$PROMPT_FD"
    IFS= read -r choice <&"$PROMPT_FD" || exit 0
    case "$choice" in
      1) cmd_install ;;
      2) cmd_update ;;
      3) cmd_status ;;
      4) cmd_logs ;;
      5) cmd_backup ;;
      6) cmd_restart ;;
      7) cmd_self_update ;;
      8) exit 0 ;;
      *) : ;;
    esac
  done
}

# ============================================================
# Main
# ============================================================

main() {
  NONINTERACTIVE=0
  local action="${1:-}"
  case "$action" in
    --version|-V)
      printf 'pluglms-deploy %s\n' "$SCRIPT_VERSION"
      ;;
    -h|--help|help)
      usage
      ;;
    install)
      shift
      cmd_install "$@"
      ;;
    update)
      cmd_update
      ;;
    status)
      cmd_status
      ;;
    logs)
      cmd_logs
      ;;
    backup)
      cmd_backup
      ;;
    restart)
      cmd_restart
      ;;
    remove)
      shift
      cmd_remove "$@"
      ;;
    self-update)
      cmd_self_update
      ;;
    menu)
      menu
      ;;
    "")
      init_prompt_io
      if [ "$CAN_PROMPT" -eq 1 ]; then
        menu
      else
        usage >&2
        err "No action given. Pipe the script through bash and pass a command, for example: ... | bash -s -- install"
        exit 1
      fi
      ;;
    *)
      err "Unknown action: ${action}"
      usage >&2
      exit 1
      ;;
  esac
}

# Library mode: tests source this file without running main.
if [ "${PLUGLMS_DEPLOY_LIB_ONLY:-0}" != "1" ]; then
  main "$@"
fi
