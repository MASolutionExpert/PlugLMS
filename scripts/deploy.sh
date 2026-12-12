#!/usr/bin/env bash
# pluglms-deploy-version: 2.3.10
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

SCRIPT_VERSION="2.3.10"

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

# Docker Hub registry mirrors commonly reachable from Iranian servers. Each
# candidate is probed from the server at runtime; only reachable ones are used.
DEFAULT_MIRROR_CANDIDATES="https://docker.arvancloud.ir https://docker.mirrors.liara.ir"
DAEMON_JSON="/etc/docker/daemon.json"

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
# Registry mirrors (slow or restricted networks)
# ============================================================

# Probe a registry or mirror: the /v2/ endpoint answering 200 or 401 means alive.
registry_ok() {
  local url="${1%/}" code
  code="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "${url}/v2/" 2>/dev/null)" || return 1
  [ "$code" = "200" ] || [ "$code" = "401" ]
}

# Join mirror URLs (one per argument) into a JSON array string.
mirror_list_to_json() {
  local m out="[" first=1
  for m in "$@"; do
    [ -n "$m" ] || continue
    [ "$first" -eq 1 ] || out="${out}, "
    out="${out}\"${m%/}\""
    first=0
  done
  printf '%s]' "$out"
}

# Set (or, with "-" as the list, remove) the Docker daemon "registry-mirrors"
# key in a daemon.json, keeping every other key. Needs python3 or jq for a safe
# merge; refuses to guess on a malformed file.
daemon_json_set_mirrors() {
  # daemon_json_set_mirrors <daemon.json> <json-array|->
  local file="$1" json="$2"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$file" "$json" <<'PY'
import json, sys
path, mirrors = sys.argv[1], sys.argv[2]
try:
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
except FileNotFoundError:
    data = {}
if not isinstance(data, dict):
    raise SystemExit(f"{path} is not a JSON object; refusing to edit it")
if mirrors == "-":
    data.pop("registry-mirrors", None)
else:
    data["registry-mirrors"] = json.loads(mirrors)
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2, sort_keys=True)
    f.write("\n")
PY
  elif command -v jq >/dev/null 2>&1; then
    if [ "$json" = "-" ]; then
      jq 'del(."registry-mirrors")' "$file" > "${file}.tmp" 2>/dev/null || { rm -f "${file}.tmp"; return 1; }
    else
      { [ -s "$file" ] && cat "$file" || printf '{}'; } \
        | jq --argjson m "$json" '. + {"registry-mirrors": $m}' > "${file}.tmp" \
        || { rm -f "${file}.tmp"; return 1; }
    fi
    mv "${file}.tmp" "$file"
  else
    err "python3 or jq is required to edit ${file}; install one of them and retry."
    return 1
  fi
}

# Point the stack images (APP_IMAGE / TOOLS_IMAGE / DB_IMAGE in .env) at a
# ghcr-compatible registry, or back to ghcr.io. A custom registry is probed
# first; nothing is changed when it does not answer.
set_ghcr_registry() {
  # set_ghcr_registry <env-file> <registry>
  local file="$1" reg="${2%/}"
  case "$reg" in
    ""|ghcr.io) reg="ghcr.io" ;;
    *)
      if ! registry_ok "https://${reg}"; then
        err "The registry ${reg} did not answer the /v2/ probe; nothing was changed."
        return 1
      fi
      ;;
  esac
  env_set "$file" "APP_IMAGE" "${reg}/${GHCR_OWNER}/pluglms"
  env_set "$file" "TOOLS_IMAGE" "${reg}/${GHCR_OWNER}/pluglms-tools"
  env_set "$file" "DB_IMAGE" "${reg}/${GHCR_OWNER}/pluglms-postgres:16-alpine"
  log_line "Stack images now pull from ${reg}"
}

# Print one [ok]/[unreach] line per registry worth knowing about.
show_mirrors_status() {
  local url
  echo "Registry reachability from this server (probe of /v2/):"
  for url in "https://docker.io" "https://ghcr.io" ${DEFAULT_MIRROR_CANDIDATES}; do
    if registry_ok "$url"; then
      info "[ok]      ${url}"
    else
      warn "[unreach] ${url}"
    fi
  done
  if command -v python3 >/dev/null 2>&1 && [ -s "$DAEMON_JSON" ]; then
    local current
    current="$(python3 - "$DAEMON_JSON" <<'PY' 2>/dev/null
import json, sys
try:
    mirrors = json.load(open(sys.argv[1])).get("registry-mirrors", [])
except Exception:
    mirrors = []
print("\n".join(mirrors) if mirrors else "(no registry-mirrors configured)")
PY
)" || current=""
    echo "Docker daemon mirrors (${DAEMON_JSON}):"
    if [ -n "$current" ]; then dim "${current}"; else dim "  (none)"; fi
  fi
  if [ -s "$ENV_FILE" ]; then
    echo "Stack images (${ENV_FILE}):"
    dim "  APP_IMAGE=$(env_get "$ENV_FILE" APP_IMAGE)"
    dim "  TOOLS_IMAGE=$(env_get "$ENV_FILE" TOOLS_IMAGE)"
    dim "  DB_IMAGE=$(env_get "$ENV_FILE" DB_IMAGE)"
  fi
}

restart_docker_daemon() {
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet docker 2>/dev/null; then
    run_silent "restart the Docker daemon" as_root systemctl restart docker
  else
    run_silent "restart the Docker daemon" as_root service docker restart
  fi
}

# Write the daemon.json registry-mirrors through a temp copy (root-safe), then
# restart the daemon and show what Docker actually picked up.
apply_daemon_mirrors() {
  # apply_daemon_mirrors <json-array|->
  local json="$1" tmp verify
  tmp="$(mktemp)"
  if [ -s "$DAEMON_JSON" ]; then
    cp "$DAEMON_JSON" "$tmp" 2>/dev/null || printf '{}\n' > "$tmp"
  else
    printf '{}\n' > "$tmp"
  fi
  daemon_json_set_mirrors "$tmp" "$json" || { rm -f "$tmp"; fail "Could not build the new ${DAEMON_JSON}."; }
  as_root mkdir -p /etc/docker
  as_root cp "$tmp" "$DAEMON_JSON" || { rm -f "$tmp"; fail "Could not write ${DAEMON_JSON}."; }
  rm -f "$tmp"
  restart_docker_daemon
  if command -v docker >/dev/null 2>&1; then
    verify="$(docker info --format '{{json .RegistryConfig.Mirrors}}' 2>/dev/null || true)"
    info "Docker now uses these mirrors: ${verify:-unknown}"
  fi
}

usage_mirrors() {
  cat <<'MIRRORS_EOF'
pluglms-deploy mirrors — registry mirrors for slow or restricted networks

Usage:
  pluglms-deploy mirrors status                    Probe docker.io, ghcr.io and the mirrors; show current settings
  pluglms-deploy mirrors on [options]              Enable Docker Hub mirrors in /etc/docker/daemon.json
      --mirror URL      Use exactly this mirror (repeatable); without it the
                        built-in candidates (ArvanCloud, Liara) are probed and
                        only reachable ones are written
      --ghcr REGISTRY   Also point the stack images at a ghcr-compatible
                        registry (rewrites APP_IMAGE/TOOLS_IMAGE/DB_IMAGE in
                        /opt/pluglms/.env); pull with 'pluglms-deploy update'
  pluglms-deploy mirrors off [--ghcr]              Remove the mirrors (and/or reset the images to ghcr.io)

Note: Docker daemon registry-mirrors only speed up Docker Hub (docker.io)
pulls. The PlugLMS images come from ghcr.io, so a ghcr proxy needs --ghcr.
MIRRORS_EOF
}

cmd_mirrors() {
  local sub="${1:-status}"
  [ "$#" -gt 0 ] && shift
  case "$sub" in
    status|-s)
      show_mirrors_status
      ;;
    on)
      local mirrors=() ghcr_reg="" reachable=() url chosen_json
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --mirror)
            [ -n "${2:-}" ] || fail "--mirror needs a URL argument."
            mirrors+=("${2%/}")
            shift 2
            ;;
          --ghcr)
            [ -n "${2:-}" ] || fail "--ghcr needs a registry argument."
            ghcr_reg="${2%/}"
            shift 2
            ;;
          --yes) shift ;;
          *) fail "Unknown option for 'mirrors on': $1 (help: pluglms-deploy mirrors)" ;;
        esac
      done
      [ "${#mirrors[@]}" -gt 0 ] || read -r -a mirrors <<< "$DEFAULT_MIRROR_CANDIDATES"
      for url in "${mirrors[@]}"; do
        if registry_ok "$url"; then
          reachable+=("$url")
          info "mirror reachable: ${url}"
        else
          warn "mirror unreachable, skipped: ${url}"
        fi
      done
      if [ "${#reachable[@]}" -eq 0 ]; then
        fail "None of the mirror candidates answered. Nothing was changed."
      fi
      chosen_json="$(mirror_list_to_json "${reachable[@]}")"
      apply_daemon_mirrors "$chosen_json"
      if [ -n "$ghcr_reg" ]; then
        [ -s "$ENV_FILE" ] || fail "${ENV_FILE} is missing; run 'pluglms-deploy install' before --ghcr."
        set_ghcr_registry "$ENV_FILE" "$ghcr_reg" || fail "The ghcr registry was not changed."
        info "Stack images now point at $(env_get "$ENV_FILE" APP_IMAGE). Pull them with: pluglms-deploy update"
      fi
      ;;
    off)
      local ghcr_reset=0
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --ghcr) ghcr_reset=1; shift ;;
          --yes) shift ;;
          *) fail "Unknown option for 'mirrors off': $1 (help: pluglms-deploy mirrors)" ;;
        esac
      done
      apply_daemon_mirrors "-"
      if [ "$ghcr_reset" -eq 1 ]; then
        [ -s "$ENV_FILE" ] || fail "${ENV_FILE} is missing; nothing to reset."
        set_ghcr_registry "$ENV_FILE" "ghcr.io"
        info "Stack images reset to ghcr.io. Pull them with: pluglms-deploy update"
      fi
      ;;
    -h|--help|help)
      usage_mirrors
      ;;
    *)
      err "Unknown mirrors action: ${sub}"
      usage_mirrors >&2
      return 1
      ;;
  esac
}

# Interactive 'change mirrors' flow for the menu.
change_mirrors_menu() {
  show_mirrors_status
  echo ""
  local ans="" reg=""
  prompt_yes_no ans "Configure Docker Hub mirrors in /etc/docker/daemon.json?" "y"
  if [ "$ans" = "y" ]; then
    ans="n"
    prompt_yes_no ans "Use a custom mirror URL (no = built-in ArvanCloud/Liara list)?" "n"
    if [ "$ans" = "y" ]; then
      prompt_text reg "Mirror URL (e.g. https://docker.example.ir)" ""
      [ -n "$reg" ] && apply_daemon_mirrors "$(mirror_list_to_json "$reg")"
    else
      cmd_mirrors on --yes
    fi
  else
    ans="n"
    prompt_yes_no ans "Remove the configured Docker Hub mirrors?" "n"
    [ "$ans" = "y" ] && apply_daemon_mirrors "-"
  fi
  echo ""
  ans="n"
  prompt_yes_no ans "Point the PlugLMS images at a ghcr-compatible mirror registry?" "n"
  if [ "$ans" = "y" ]; then
    prompt_text reg "Registry (e.g. ghcr-proxy.example.ir, empty = back to ghcr.io)" ""
    if [ -n "$reg" ]; then
      [ -s "$ENV_FILE" ] || fail "${ENV_FILE} is missing; run 'pluglms-deploy install' first."
      set_ghcr_registry "$ENV_FILE" "$reg" && info "Pull the images with: pluglms-deploy update"
    else
      [ -s "$ENV_FILE" ] && set_ghcr_registry "$ENV_FILE" "ghcr.io"
    fi
  fi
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
# GitHub orders /releases by creation date, which is not always version
# order; take the last 10 and keep the semver-newest.
fetch_latest_tag() {
  local json tags tag best
  json="$(curl -fsSL --max-time 30 "https://api.github.com/repos/${REPO_SLUG}/releases?per_page=10")" || return 1
  # The API returns pretty-printed JSON, but read compact JSON too: grep out
  # every tag_name, however the payload is formatted.
  tags="$(printf '%s\n' "$json" | grep -o '"tag_name":[[:space:]]*"[^"]*"' | sed 's/.*:[[:space:]]*"\([^"]*\)"$/\1/')"
  [ -n "$tags" ] || return 1
  best=""
  while IFS= read -r tag; do
    [ -n "$tag" ] || continue
    if [ -z "$best" ] || version_gt "$(strip_v "$tag")" "$(strip_v "$best")"; then
      best="$tag"
    fi
  done <<EOF
$tags
EOF
  [ -n "$best" ] || return 1
  printf '%s' "$best"
}

# Split a version into S_MAJ/S_MIN/S_PAT (numbers) and S_PRE (the prerelease
# suffix, or empty); tolerates a leading "v" and missing parts.
semver_split() {
  local v="${1#v}" rest
  rest="$v"
  S_PRE=""
  case "$v" in
    *-*) rest="${v%%-*}"; S_PRE="${v#*-}" ;;
  esac
  local IFS=.
  # shellcheck disable=SC2086  # intentional split on "."
  set -- $rest
  S_MAJ="${1:-0}"; S_MIN="${2:-0}"; S_PAT="${3:-0}"
  case "$S_MAJ" in ''|*[!0-9]*) S_MAJ=0 ;; esac
  case "$S_MIN" in ''|*[!0-9]*) S_MIN=0 ;; esac
  case "$S_PAT" in ''|*[!0-9]*) S_PAT=0 ;; esac
}

# Compare semantic versions: returns 0 if $1 > $2. Per semver a prerelease
# sorts BEFORE its own release (0.2.1-alpha.15 < 0.2.1), so a server on the
# last prerelease moves up to the stable of the same number. (The previous
# `sort -V` based comparison ranked the prerelease above the release and
# blocked that update with "Already on the newest release".)
version_gt() {
  local a="$1" b="$2"
  [ "$a" != "$b" ] || return 1
  semver_split "$a"; local a_maj=$S_MAJ a_min=$S_MIN a_pat=$S_PAT a_pre=$S_PRE
  semver_split "$b"; local b_maj=$S_MAJ b_min=$S_MIN b_pat=$S_PAT b_pre=$S_PRE
  if [ "$a_maj" -ne "$b_maj" ]; then [ "$a_maj" -gt "$b_maj" ]; return; fi
  if [ "$a_min" -ne "$b_min" ]; then [ "$a_min" -gt "$b_min" ]; return; fi
  if [ "$a_pat" -ne "$b_pat" ]; then [ "$a_pat" -gt "$b_pat" ]; return; fi
  # Same X.Y.Z: a release outranks any prerelease; two releases are equal.
  if [ -z "$a_pre" ] || [ -z "$b_pre" ]; then
    [ -z "$a_pre" ] && [ -n "$b_pre" ]
    return
  fi
  # Both prereleases: rank alpha < beta < rc, then the trailing number.
  local a_kind a_num b_kind b_num a_rank=9 b_rank=9
  a_kind="${a_pre%%[.-]*}"; a_num="${a_pre##*[.-]}"
  b_kind="${b_pre%%[.-]*}"; b_num="${b_pre##*[.-]}"
  case "$a_kind" in alpha) a_rank=1 ;; beta) a_rank=2 ;; rc) a_rank=3 ;; esac
  case "$b_kind" in alpha) b_rank=1 ;; beta) b_rank=2 ;; rc) b_rank=3 ;; esac
  if [ "$a_rank" -ne "$b_rank" ]; then [ "$a_rank" -gt "$b_rank" ]; return; fi
  case "$a_num" in ''|*[!0-9]*) a_num=0 ;; esac
  case "$b_num" in ''|*[!0-9]*) b_num=0 ;; esac
  if [ "$a_num" -ne "$b_num" ]; then [ "$a_num" -gt "$b_num" ]; return; fi
  return 1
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
    # rotated: the database volume was initialized with it. If it is lost
    # entirely, update recovers it from the db container and stops with a
    # clear error instead of inventing one that the volume rejects.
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
          POSTGRES_USER) env_set "$target" "$key" "pluglms" ;;
          POSTGRES_DB) env_set "$target" "$key" "pluglms" ;;
          TOOLS_IMAGE) env_set "$target" "$key" "$TOOLS_IMAGE" ;;
          APP_IMAGE) env_set "$target" "$key" "$APP_IMAGE" ;;
                    POSTGRES_PASSWORD) : ;;
          JWT_ACCESS_SECRET|JWT_REFRESH_SECRET|SETTINGS_ENCRYPTION_KEY) env_set "$target" "$key" "$(gen_secret 32)" ;;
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

# The image tag of the app container in any state (running or stopped), or an
# empty string when the container does not exist. This is the truth about what
# the server runs; the .env IMAGE_TAG can drift from it when a previous update
# failed between the tag bump and the container swap.
running_app_tag() {
  local image
  image="$(as_root docker ps -a --format '{{.Image}}' --filter 'name=pluglms-app-1' 2>/dev/null | head -n1 || true)"
  case "$image" in
    *:*) printf '%s' "${image##*:}" ;;
    *) printf '' ;;
  esac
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

# Gate used by install and update: wait until the one-shot migrate service
# has exited with code 0 before the app health check. docker compose already
# starts the app only after "migrate" completed, but failing fast here shows
# the migration error at once, instead of an app restart loop.
wait_migrate_success() {
  local timeout="${MIGRATE_TIMEOUT:-180}" waited=0 cid status exit_code out
  cid="$(compose ps -q migrate 2>/dev/null | head -1)"
  if [ -z "$cid" ]; then
    return 0  # no migrate container was created; nothing to gate on
  fi
  info "Waiting for the database migration to finish (up to ${timeout}s) ..."
  while [ "$waited" -lt "$timeout" ]; do
    status="$(as_root docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null || true)"
    case "$status" in
      exited)
        exit_code="$(as_root docker inspect -f '{{.State.ExitCode}}' "$cid" 2>/dev/null || echo 1)"
        if [ "$exit_code" = "0" ]; then
          info "Database migration finished."
          return 0
        fi
        out="$(compose logs --tail=40 migrate 2>&1 || true)"
        log_line "Migration failed (exit code ${exit_code}). Recent migrate logs:"
        printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
        err "Database migration failed (exit code ${exit_code}). The app was not started."
        err "The reason is in the migrate logs: ${LOG_FILE} or run: pluglms-deploy db doctor"
        return 1
        ;;
      *)
        sleep 3
        waited=$((waited + 3))
        ;;
    esac
  done
  warn "The migration did not finish within ${timeout}s. Check: pluglms-deploy logs"
  return 1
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

# Refuse to start a download when the disk is nearly full: a pull that dies
# on ENOSPC leaves a pending update behind. <context> is printed in the error.
preflight_disk_space() {
  local min_mb="$1" context="${2:-this operation}" avail_mb
  avail_mb="$(df -Pm / 2>/dev/null | awk 'NR==2 {print $4}')"
  case "$avail_mb" in ''|*[!0-9]*)
    warn "Could not read the free disk space; continuing without the disk check."
    return 0
    ;;
  esac
  if [ "$avail_mb" -lt "$min_mb" ]; then
    err "Only ${avail_mb} MB are free on / but at least ${min_mb} MB are needed for ${context}."
    err "Free space first, for example:"
    err "  sudo docker image prune -a -f    # removes images no container uses"
    err "  sudo journalctl --vacuum-size=50M && sudo apt-get clean"
    return 1
  fi
  info "Disk space OK (${avail_mb} MB free)."
  return 0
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

  # Containers from a previous install may still hold configuration that a
  # full-disk crash truncated out of .env: recover it before any value is
  # read or written (same recovery as update).
  local install_db_keys install_app_keys
  read -r -a install_db_keys <<< "$ENV_RESTORE_KEYS_DB"
  read -r -a install_app_keys <<< "$ENV_RESTORE_KEYS_APP"
  container_env_restore pluglms-db-1 "${install_db_keys[@]}"
  container_env_restore pluglms-app-1 "${install_app_keys[@]}"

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

  # An existing database volume was initialized with the POSTGRES_PASSWORD of
  # its first install; the postgres image ignores POSTGRES_PASSWORD for a
  # volume that already has data. Fill a lost password and align the database
  # user with .env before the stack (and its migrations) starts.
  install_db_password_stage || return 1

  if [ -n "$admin_pw" ]; then
    encrypt_super_admin_password "$admin_pw"
  else
    info "Existing super-admin password kept."
  fi

  info "Starting PlugLMS ..."
  run_silent "docker compose up -d" compose up -d

  # Fail fast when the database migration fails: the app must not boot on a
  # schema it does not match.
  if ! wait_migrate_success; then
    dump_diagnostics
    log_line "install finished: migration failed"
    return 1
  fi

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
# Configuration recovery / preflight for update
# ============================================================

# Keys the stack cannot start without. Checked before anything is downloaded
# or restarted, so a broken configuration fails fast with a clear list.
ENV_REQUIRED_KEYS="POSTGRES_USER POSTGRES_DB POSTGRES_PASSWORD JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER SUPER_ADMIN_USERNAME"

# Keys restored from the containers when .env lost them (a full disk can
# truncate .env writes; env_set uses mktemp+mv). The db container holds the
# POSTGRES_* values, the app container its own secrets. Values are never
# printed and never logged; only the key name is shown.
ENV_RESTORE_KEYS_DB="POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB"
ENV_RESTORE_KEYS_APP="SUPER_ADMIN_USERNAME JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER SUPER_ADMIN_PHONE SMS_PROVIDER KAVENEGAR_API_KEY KAVENEGAR_SENDER"

# Fill every missing/empty key in .env from the environment of a container
# (works for running and stopped containers, unlike docker exec). Nothing is
# overwritten: only keys that are absent or blank are filled.
container_env_restore() {
  local container="$1"; shift
  local all key val
  [ "$(as_root docker inspect -f '{{.Id}}' "$container" 2>/dev/null || true)" ] || return 0
  all="$(as_root docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" 2>/dev/null || true)"
  [ -n "$all" ] || { warn "Could not read the environment of ${container}; skipping the restore from it."; return 0; }
  for key in "$@"; do
    val="$(env_get "$ENV_FILE" "$key")"
    [ -n "$val" ] && continue
    val="$(printf '%s\n' "$all" | sed -n "s/^${key}=//p" | head -1)"
    if [ -n "$val" ]; then
      env_set "$ENV_FILE" "$key" "$val"
      register_secret "$val"
      info "Restored ${key} from the ${container} environment."
    fi
  done
  return 0
}

# Stop the update BEFORE touching containers when required keys are still
# missing, instead of failing half-way (broken backup, failed migration).
env_require_keys() {
  local key val missing=0
  for key in "$@"; do
    val="$(env_get "$ENV_FILE" "$key")"
    if [ -z "$val" ]; then
      err "Required configuration key ${key} is missing or empty in ${ENV_FILE}."
      missing=1
    fi
  done
  [ "$missing" -eq 0 ] || fail "The configuration is incomplete; update stopped before anything was changed. Repair ${ENV_FILE} or run 'pluglms-deploy install' (it repairs the existing configuration)."
  return 0
}

# The seed needs the encrypted super-admin password. If .env lost it, ask for
# a new one (same rules as install) instead of letting the migration fail.
ensure_super_admin_password() {
  local pw
  [ -n "$(env_get "$ENV_FILE" "SUPER_ADMIN_PASSWORD_ENCRYPTED")" ] && return 0
  init_prompt_io
  if [ "${NONINTERACTIVE:-0}" -eq 1 ] || [ "$CAN_PROMPT" -ne 1 ]; then
    fail "SUPER_ADMIN_PASSWORD_ENCRYPTED is empty in ${ENV_FILE}: the database seed would fail. Re-run 'pluglms-deploy update' in a terminal to set a new super-admin password, or run 'pluglms-deploy install'."
  fi
  warn "SUPER_ADMIN_PASSWORD_ENCRYPTED is empty; the seed needs it."
  while :; do
    prompt_text pw "Choose a new super-admin password (min 12 characters): " "" secret
    validate_admin_password "$pw" && break
  done
  encrypt_super_admin_password "$pw"
  return 0
}

# ============================================================
# Update
# ============================================================

cmd_update() {
  [ -f "$ENV_FILE" ] || fail "PlugLMS is not installed here (${ENV_FILE} missing). Run: pluglms-deploy install"
  preflight_root
  log_line "update start (v${SCRIPT_VERSION})"
  # Recover configuration that a full-disk crash truncated from the containers
  # that still hold it, then heal the rest (same rules as install) and
  # regenerate the compose file (a stale template made compose print variable
  # warnings).
  local db_keys=() app_keys=() required_keys=()
  read -r -a db_keys <<< "$ENV_RESTORE_KEYS_DB"
  read -r -a app_keys <<< "$ENV_RESTORE_KEYS_APP"
  read -r -a required_keys <<< "$ENV_REQUIRED_KEYS"
  container_env_restore pluglms-db-1 "${db_keys[@]}"
  container_env_restore pluglms-app-1 "${app_keys[@]}"
  write_env_file "$INSTALL_DIR"
  write_compose_file "$INSTALL_DIR"
  env_require_keys "${required_keys[@]}"

  local current_tag latest_tag target previous_tag running_tag pending
  current_tag="$(env_get "$ENV_FILE" "IMAGE_TAG")"
  current_tag="${current_tag:-latest}"
  running_tag="$(running_app_tag)"
  info "Current tag: ${current_tag} (running: ${running_tag:-none})"

  info "Looking up the newest release ..."
  latest_tag="$(fetch_latest_tag || true)"
  pending=0
  if [ -n "$latest_tag" ]; then
    target="$(strip_v "$latest_tag")"
    if version_gt "$target" "$current_tag" || [ "$current_tag" = "latest" ]; then
      info "Updating to ${target} ..."
      previous_tag="$current_tag"
      env_set "$ENV_FILE" "IMAGE_TAG" "$target"
      current_tag="$target"
      pending=1
    elif [ -n "$running_tag" ] && [ "$running_tag" != "$current_tag" ]; then
      # A previous update bumped the tag but died before the containers moved
      # (a failed or interrupted pull). Finish that pending update instead of
      # reporting an up-to-date system that runs an older release.
      warn "The running app is ${running_tag} but the configured tag is ${current_tag}; finishing the pending update ..."
      previous_tag="$running_tag"
      pending=1
    else
      info "Already on the newest release (${current_tag}). Nothing to update."
      return 0
    fi
  else
    warn "Could not reach the GitHub API. Keeping the current tag."
    previous_tag="$current_tag"
    pending=1
  fi

  # A pull that dies on ENOSPC leaves a pending update behind; check first.
  if ! preflight_disk_space 3072 "pulling the new images"; then
    [ "$pending" -eq 1 ] && env_set "$ENV_FILE" "IMAGE_TAG" "$previous_tag"
    log_line "update finished: not enough disk space"
    return 1
  fi

  make_backup "pre-update" || warn "Backup failed; continuing with the update."

  info "Pulling the new images (app, tools and db) ..."
  # Docker keeps partially downloaded layers between attempts, so a retry
  # resumes a stalled download instead of starting over. Connections to
  # ghcr.io often stall mid-layer on slow routes; three attempts with a pause
  # ride that out.
  local pull_out pull_status attempt pull_ok=0
  for attempt in 1 2 3; do
    log_line "Running: docker compose pull (attempt ${attempt}/3)"
    pull_out="$(compose pull db migrate app 2>&1)" && pull_status=0 || pull_status=$?
    if [ -n "$pull_out" ]; then
      printf '%s\n' "$(mask_text "$pull_out")" >> "$LOG_FILE" 2>/dev/null || true
    fi
    if [ "$pull_status" -eq 0 ]; then
      pull_ok=1
      break
    fi
    warn "docker compose pull failed (attempt ${attempt}/3)."
    [ "$attempt" -lt 3 ] && sleep 20
  done
  if [ "$pull_ok" -ne 1 ]; then
    # Restore the tag that actually runs, so .env never claims a release the
    # server does not have and a later update is not locked out.
    env_set "$ENV_FILE" "IMAGE_TAG" "$previous_tag"
    err "The pull failed after 3 attempts. IMAGE_TAG was restored to ${previous_tag}; the running containers are untouched."
    err "Re-run 'pluglms-deploy update' when the connection to ghcr.io is stable. Full output: ${LOG_FILE}"
    log_line "update finished: pull failed"
    return 1
  fi

  # The seed needs the encrypted super-admin password; ask for a new one now
  # if .env lost it, so the migration below cannot fail for that reason.
  ensure_super_admin_password

  info "Restarting with the new image ..."
  run_silent "docker compose up -d" compose up -d

  # Run and check the migrations of the new release before the health gate.
  if ! wait_migrate_success; then
    dump_diagnostics
    log_line "update finished: migration failed"
    return 1
  fi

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
# Database operations (the db subcommand family)
# ============================================================

# The db commands work only on an installed instance.
db_require_install() {
  [ -f "$ENV_FILE" ] || fail "PlugLMS is not installed here (${ENV_FILE} missing). Run: pluglms-deploy install"
  [ -f "$COMPOSE_FILE" ] || fail "The compose file is missing (${COMPOSE_FILE}). Run: pluglms-deploy install"
}

# True when the db service container is running right now.
db_container_running() {
  compose ps --services --filter status=running 2>/dev/null | grep -qx db
}

# psql inside the db container. The password never appears on the command
# line: the container authenticates with its own environment.
db_psql() {
  local pg_user pg_db
  pg_user="$(env_get "$ENV_FILE" "POSTGRES_USER")"
  pg_db="$(env_get "$ENV_FILE" "POSTGRES_DB")"
  compose exec -T db psql -v ON_ERROR_STOP=1 -U "$pg_user" -d "$pg_db" "$@"
}

# Set the database user's password to the POSTGRES_PASSWORD in .env. The
# connection goes over the trusted local socket inside the db container, so
# no old password is needed; the value is piped on stdin and never appears on
# a command line or in a log.
db_sync_password() {
  local pg_user pg_db pw
  pg_user="$(env_get "$ENV_FILE" "POSTGRES_USER")"
  pg_db="$(env_get "$ENV_FILE" "POSTGRES_DB")"
  pw="$(env_get "$ENV_FILE" "POSTGRES_PASSWORD")"
  [ -n "$pw" ] || return 1
  compose exec -T db psql -v ON_ERROR_STOP=1 -U "$pg_user" -d "$pg_db" -f - <<SQL
ALTER USER "${pg_user}" WITH PASSWORD '${pw}';
SQL
}

# Install stage: make the database password consistent before the full stack
# starts. If POSTGRES_PASSWORD was lost (empty in .env), generate one and
# remember to re-align the database user with it. If a database volume already
# exists, start the db service alone, wait until it is ready, and set the
# database user's password to the value in .env, so migrations can
# authenticate.
install_db_password_stage() {
  local db_volume pw_fill=0
  db_volume="$(as_root docker volume ls -q --filter name=pluglms_db-data 2>/dev/null || true)"
  if [ -z "$(env_get "$ENV_FILE" "POSTGRES_PASSWORD")" ]; then
    env_set "$ENV_FILE" "POSTGRES_PASSWORD" "$(gen_secret 24)"
    register_secret "$(env_get "$ENV_FILE" "POSTGRES_PASSWORD")"
    pw_fill=1
    info "POSTGRES_PASSWORD was empty in ${ENV_FILE}; a new one was generated."
  fi
  if [ -n "$db_volume" ]; then
    info "Existing database volume found; starting the database alone ..."
    run_silent "docker compose up -d db" compose up -d db
    local tries=1
    until compose exec -T db pg_isready -U "$(env_get "$ENV_FILE" "POSTGRES_USER")" >/dev/null 2>&1; do
      if [ "$tries" -ge 30 ]; then
        err "The database did not become ready. Check: cd ${INSTALL_DIR} && sudo docker compose logs db"
        return 1
      fi
      sleep 2
      tries=$((tries + 1))
    done
    if [ "$pw_fill" -eq 1 ]; then
      if db_sync_password; then
        info "The database user password was aligned with ${ENV_FILE}."
      else
        err "Could not align the database password. Check: cd ${INSTALL_DIR} && sudo docker compose logs db"
        return 1
      fi
    fi
  fi
}

# Quick check: database up, and how the app sees it. A missing app answer is
# a warning, not a failure: the app may be restarting on purpose.
db_health() {
  db_require_install
  if ! db_container_running; then
    err "The database container is not running. Check: pluglms-deploy status"
    return 1
  fi
  if ! compose exec -T db pg_isready -U "$(env_get "$ENV_FILE" "POSTGRES_USER")" >/dev/null 2>&1; then
    err "The database is not accepting connections yet. Try again in a moment."
    return 1
  fi
  info "Database: up and accepting connections."
  local port code
  port="$(env_get "$ENV_FILE" "APP_PORT")"
  port="${port:-$DEFAULT_PORT}"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${port}/api/health" || true)"
  if [ "$code" = "200" ]; then
    info "App health: OK."
  else
    warn "App health: NOT responding (code ${code:-none}). The app may still be starting."
    warn "If this stays: pluglms-deploy logs"
  fi
  return 0
}

# The database doctor: read-only checks, one [ok]/[warn]/[FAIL] line each.
# Returns non-zero only when a [FAIL] finding exists.
db_doctor() {
  db_require_install
  local problems=0 failures=0 pg_user pg_db out
  pg_user="$(env_get "$ENV_FILE" "POSTGRES_USER")"
  pg_db="$(env_get "$ENV_FILE" "POSTGRES_DB")"
  db_ok()   { printf '%b\n' "  ${C_GREEN}[ok]${C_RESET}   ${*}"; }
  db_warn() { printf '%b\n' "  ${C_YELLOW}[warn]${C_RESET} ${*}"; problems=$((problems + 1)); }
  db_fail() { printf '%b\n' "  ${C_RED}[FAIL]${C_RESET} ${*}"; problems=$((problems + 1)); failures=$((failures + 1)); }

  info "Database doctor (read-only checks)"

  if db_container_running; then
    db_ok "database container is running"
  else
    db_fail "database container is not running (try: pluglms-deploy restart)"
    db_warn "the database-dependent checks below were skipped"
    return 1
  fi

  if compose exec -T db pg_isready -U "$pg_user" >/dev/null 2>&1; then
    db_ok "PostgreSQL accepts connections"
  else
    db_fail "PostgreSQL does not accept connections"
  fi

  # Stderr of docker compose (interpolation warnings and similar noise) is
  # dropped here: only the psql answer may decide a check.
  out="$(db_psql -tAc 'SELECT 1' 2>/dev/null || true)"
  if [ "$(printf '%s' "$out" | tr -d '[:space:]')" = "1" ]; then
    db_ok "query test (SELECT 1)"
  else
    db_fail "query test failed: $(mask_text "$(printf '%s' "$out" | tail -n 1)")"
  fi

  out="$(db_psql -tAc 'SHOW server_version' 2>/dev/null || true)"
  out="$(printf '%s' "$out" | tr -d '[:space:]')"
  case "$out" in
    ''|*[!0-9.]*) db_warn "could not read the PostgreSQL version" ;;
    *)            db_ok "PostgreSQL version: ${out}" ;;
  esac

  out="$(db_psql -tAc "SELECT pg_size_pretty(pg_database_size('${pg_db}'))" 2>/dev/null || true)"
  out="$(printf '%s' "$out" | tr -d '[:space:]')"
  case "$out" in
    ''|*error*|*Error*|*ERROR*) db_warn "could not read the database size" ;;
    *)                          db_ok "database size: ${out}" ;;
  esac

  local port code
  port="$(env_get "$ENV_FILE" "APP_PORT")"
  port="${port:-$DEFAULT_PORT}"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${port}/api/health" || true)"
  if [ "$code" = "200" ]; then
    db_ok "app health endpoint (/api/health)"
  else
    db_warn "app health endpoint answered ${code:-none} (the app may be restarting)"
  fi

  out="$(compose run --rm --entrypoint npx migrate prisma migrate status 2>&1 || true)"
  log_line "db doctor: prisma migrate status output:"
  printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
  if printf '%s' "$out" | grep -qi 'up to date'; then
    db_ok "migrations are up to date (prisma migrate status)"
  else
    db_warn "migrations may be pending or the status could not be read; run: pluglms-deploy db migrate"
  fi

  out="$(db_psql -tAc 'SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL' 2>/dev/null || true)"
  out="$(printf '%s' "$out" | tr -d '[:space:]')"
  case "$out" in
    0)                 db_ok "no failed or rolled-back migration rows" ;;
    ''|*[!0-9]*)       db_warn "could not read the migrations table" ;;
    *)                 db_fail "${out} unfinished or rolled-back migration row(s); check the logs" ;;
  esac

  # Schema parity: compare the live database with prisma/schema.prisma
  # (--exit-code: 0 = same schema, non-zero = differences or an error).
  # DATABASE_URL is expanded inside the container only, so the password
  # never reaches a command line or a log.
  local parity_rc=0
  # shellcheck disable=SC2016
  out="$(compose run --rm --entrypoint sh migrate -c 'npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code' 2>&1)" || parity_rc=$?
  log_line "db doctor: prisma migrate diff output:"
  printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
  if [ "$parity_rc" -eq 0 ]; then
    db_ok "database schema matches prisma/schema.prisma (prisma migrate diff)"
  elif [ -n "$(printf '%s' "$out" | tr -d '[:space:]')" ]; then
    db_warn "schema drift: the database differs from prisma/schema.prisma (diff exit ${parity_rc})"
    local diff_line shown=0
    while IFS= read -r diff_line; do
      [ -n "$diff_line" ] || continue
      dim "         $(mask_text "$diff_line")"
      shown=$((shown + 1))
      [ "$shown" -ge 15 ] && { dim "         ... (full diff: ${LOG_FILE})"; break; }
    done <<DIFF_EOF
$(mask_text "$out")
DIFF_EOF
  else
    db_warn "could not run the schema diff (exit ${parity_rc}); full output: ${LOG_FILE}"
  fi

  local newest mtime age_days
  # shellcheck disable=SC2012
  newest="$(ls -1t "${BACKUP_DIR}"/pluglms-db-*.sql.gz 2>/dev/null | head -1)"
  if [ -z "$newest" ]; then
    db_warn "no backups found in ${BACKUP_DIR} (run: pluglms-deploy db backup)"
  else
    mtime="$(stat -c %Y "$newest" 2>/dev/null || echo 0)"
    age_days=$(( ($(date +%s) - mtime) / 86400 ))
    if [ "$age_days" -gt 7 ]; then
      db_warn "the newest backup is ${age_days} day(s) old (run: pluglms-deploy db backup)"
    else
      db_ok "backups exist; the newest is ${age_days} day(s) old"
    fi
  fi

  echo ""
  # The exit code follows the contract: 1 only when a [FAIL] finding exists,
  # so warnings alone do not fail scripted runs.
  if [ "$failures" -gt 0 ]; then
    warn "Doctor result: ${problems} finding(s), including ${failures} failure(s)."
    return 1
  fi
  if [ "$problems" -eq 0 ]; then
    info "Doctor result: no problems found."
  else
    warn "Doctor result: ${problems} finding(s), no failures."
  fi
  return 0
}

# List the backups as a small table (newest first).
db_list_backups() {
  db_require_install
  local f found=0
  local -a files=()
  # shellcheck disable=SC2012
  while IFS= read -r f; do
    [ -n "$f" ] && files+=("$f")
  done < <(ls -1t "${BACKUP_DIR}"/pluglms-db-*.sql.gz 2>/dev/null)
  if [ "${#files[@]}" -eq 0 ]; then
    info "No backups in ${BACKUP_DIR} yet. Create one: pluglms-deploy db backup"
    return 0
  fi
  info "Backups in ${BACKUP_DIR} (newest first):"
  for f in "${files[@]}"; do
    dim "  $(basename "$f")  $(stat -c %s "$f" 2>/dev/null || echo '?') bytes  $(date -u -d "@$(stat -c %Y "$f" 2>/dev/null || echo 0)" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || echo '?')"
    found=$((found + 1))
  done
  info "${found} backup(s). Restore one with: pluglms-deploy db restore <file>"
}

# Run the one-shot migrate service (prisma migrate deploy + seed) and fail
# the command when it fails. Only for explicit db migrate calls.
db_run_migrate() {
  local out status
  info "Applying pending migrations (prisma migrate deploy + seed) ..."
  out="$(compose run --rm migrate 2>&1)"
  status=$?
  printf '%s\n' "$(mask_text "$out")" >> "$LOG_FILE" 2>/dev/null || true
  if [ "$status" -ne 0 ]; then
    err "Migration failed (exit ${status}). Full output: ${LOG_FILE}"
    return 1
  fi
  info "Migrations applied."
  return 0
}

# Restore a gzip dump into the running database. Destructive: the current
# database content is replaced, so confirm first and keep a fresh backup of
# the current state before anything is dropped.
db_restore() {
  db_require_install
  local file="" force=0 arg
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes|-y) force=1 ;;
      -h|--help) db_usage; return 0 ;;
      *) file="$1" ;;
    esac
    shift
  done
  [ -n "$file" ] || fail "Usage: pluglms-deploy db restore <backup-file.sql.gz> [--yes]"
  [ -f "$file" ] || fail "Backup file not found: ${file}"
  if ! gzip -t "$file" 2>/dev/null; then
    fail "The file is not a valid gzip archive: ${file}"
  fi

  # Confirm the destructive step (TTY, --yes, or NONINTERACTIVE).
  if [ "$force" -ne 1 ] && [ "${NONINTERACTIVE:-0}" -ne 1 ]; then
    init_prompt_io
    if [ "$CAN_PROMPT" -ne 1 ]; then
      fail "Restore replaces all current data. Confirm in a terminal or run: pluglms-deploy db restore '${file}' --yes"
    fi
    local answer="n"
    prompt_yes_no answer "Restore will REPLACE the current database content. Continue?" "n"
    [ "$answer" = "y" ] || { info "Aborted. Nothing was restored."; return 0; }
  fi

  preflight_root
  log_line "db restore start: ${file}"

  # Keep a backup of the current state before anything is destroyed.
  info "Saving a safety backup of the current database first ..."
  make_backup "pre-restore"

  info "Stopping the app while the restore runs ..."
  run_silent "docker compose stop app" compose stop app

  local pg_user pg_db
  pg_user="$(env_get "$ENV_FILE" "POSTGRES_USER")"
  pg_db="$(env_get "$ENV_FILE" "POSTGRES_DB")"

  info "Dropping and recreating the public schema ..."
  if ! db_psql -q -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO \"${pg_user}\"; GRANT ALL ON SCHEMA public TO public;" > "${LOG_DIR}/restore.log" 2>&1; then
    err "Dropping the schema failed. The app is still stopped. Read ${LOG_DIR}/restore.log"
    err "Restart the app with: pluglms-deploy restart"
    log_line "db restore failed (drop schema)"
    return 1
  fi

  info "Restoring ${file} ..."
  if ! gunzip -c "$file" | db_psql >> "${LOG_DIR}/restore.log" 2>&1; then
    err "The restore failed part-way (psql stopped at the first error)."
    err "The database is now partially restored. Read ${LOG_DIR}/restore.log"
    err "Fix the cause, or restore an older backup from ${BACKUP_DIR}."
    err "The pre-restore backup made just now is safe to restore again."
    log_line "db restore failed (psql)"
    return 1
  fi

  info "Bringing the schema fully up to date (migrate + seed) ..."
  if ! db_run_migrate; then
    err "The restored database does not pass migrations. The app stays stopped."
    err "Restore a different backup or contact support; then: pluglms-deploy db migrate"
    log_line "db restore failed (migrate)"
    return 1
  fi

  info "Starting the app again ..."
  run_silent "docker compose up -d" compose up -d

  local port
  port="$(env_get "$ENV_FILE" "APP_PORT")"
  port="${port:-$DEFAULT_PORT}"
  if ! wait_healthy "$port"; then
    err "The restore finished but the app is not healthy yet."
    err "The reason is in the app logs: run pluglms-deploy logs"
    log_line "db restore finished UNHEALTHY"
    return 1
  fi

  info "Restore done from: ${file}"
  log_line "db restore done: ${file}"
}

# The database menu (option 5 in the main menu).
db_menu() {
  init_prompt_io
  if [ "$CAN_PROMPT" -ne 1 ]; then
    err "The menu needs a terminal. Use a command instead, for example: pluglms-deploy db backup"
    return 1
  fi
  while true; do
    echo ""
    printf '%b\n' "${C_BOLD}Database menu${C_RESET}"
    echo " 1) Backup now"
    echo " 2) Restore from a backup"
    echo " 3) Doctor (full database check)"
    echo " 4) Back to the main menu"
    local choice="" f=""
    printf '%b' "${C_CYAN}Choose [1-4]: ${C_RESET}" >&"$PROMPT_FD"
    IFS= read -r choice <&"$PROMPT_FD" || return 0
    case "$choice" in
      1) cmd_db backup ;;
      2)
        prompt_text f "Path of the backup file to restore" "${BACKUP_DIR}/"
        [ -n "$f" ] && cmd_db restore "$f"
        ;;
      3) cmd_db doctor ;;
      4) return 0 ;;
      *) : ;;
    esac
  done
}

db_usage() {
  cat <<'DBUSAGE_EOF'
Usage: pluglms-deploy db <action>

Actions:
  backup               Dump the database to /opt/pluglms/backups (gzip)
  restore FILE         Restore a gzip dump; asks for confirmation, saves a
                       safety backup of the current data first, stops the app,
                       restores, migrates, and restarts the app
  list                 List the backups in /opt/pluglms/backups
  status               Show containers and health (same as pluglms-deploy status)
  health               Check that the database accepts connections and the app answers
  doctor               Full read-only database check ([ok]/[warn]/[FAIL] per check)
  migrate              Apply pending migrations (prisma migrate deploy + seed)
  help                 Show this help

Examples:
  pluglms-deploy db backup
  pluglms-deploy db list
  pluglms-deploy db restore /opt/pluglms/backups/pluglms-db-20260101-120000-manual.sql.gz
  pluglms-deploy db doctor
DBUSAGE_EOF
}

# Entry point for `pluglms-deploy db <action>`.
cmd_db() {
  local action="${1:-}"
  [ -n "$action" ] || { db_usage; return 0; }
  shift
  case "$action" in
    backup)
      preflight_root
      make_backup "manual"
      ;;
    restore)
      db_restore "$@"
      ;;
    list)
      db_list_backups
      ;;
    status)
      cmd_status
      ;;
    health)
      db_health
      ;;
    doctor)
      db_doctor
      ;;
    migrate)
      db_require_install
      preflight_root
      db_run_migrate
      ;;
    help|-h|--help)
      db_usage
      ;;
    *)
      err "Unknown db action: ${action}"
      db_usage >&2
      return 1
      ;;
  esac
}

# ============================================================
# Small commands
# ============================================================

cmd_status() {
  [ -f "$ENV_FILE" ] || fail "PlugLMS is not installed here."
  info "PlugLMS status"
  dim "  Install dir : ${INSTALL_DIR}"
  dim "  Config      : ${ENV_FILE}"
  dim "  Image tag   : $(env_get "$ENV_FILE" "IMAGE_TAG") (running: $(running_app_tag))"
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

remove_usage() {
  cat <<'RUSAGE_EOF'
Usage: pluglms-deploy uninstall [options]
       pluglms-deploy remove [options]      (alias)

Removes PlugLMS completely: containers, database volume, networks, the
project images (with the pull cache), /opt/pluglms (compose file, .env, logs)
and the global pluglms-deploy command.

Options:
  --yes               No confirmation question
  --purge-backups     Also delete the database backups in /opt/pluglms/backups
                      (default: the backups are kept)
  -h, --help          Show this help
RUSAGE_EOF
}

cmd_uninstall() {
  local arg purge_backups=0 answer="n" ab=""
  for arg in "$@"; do
    case "$arg" in
      --yes|-y)        NONINTERACTIVE=1 ;;
      --purge-backups) purge_backups=1 ;;
      -h|--help)       remove_usage; return 0 ;;
      *)               err "Unknown option: $arg (help: pluglms-deploy uninstall --help)"; return 1 ;;
    esac
  done
  preflight_root
  if [ ! -f "$ENV_FILE" ] && [ -z "$(as_root docker ps -aq --filter 'name=pluglms-' 2>/dev/null || true)" ]; then
    info "PlugLMS is not installed here. Nothing to remove."
    return 0
  fi
  if [ "${NONINTERACTIVE:-0}" -eq 1 ]; then
    answer="y"
  else
    init_prompt_io
    if [ "$CAN_PROMPT" -eq 1 ]; then
      prompt_yes_no answer "This DELETES all PlugLMS containers, data and configuration. Continue?" "n"
      if [ "$answer" = "y" ] && [ "$purge_backups" -eq 0 ]; then
        prompt_yes_no ab "Also delete the database backups in ${BACKUP_DIR}? They are kept by default." "n"
        [ "$ab" = "y" ] && purge_backups=1
      fi
    else
      fail "Uninstall deletes all data, so confirm it in a terminal or run: pluglms-deploy uninstall --yes"
    fi
  fi
  [ "$answer" = "y" ] || { info "Aborted. Nothing was removed."; return 0; }

  info "Stopping and removing containers, volumes and networks ..."
  if [ -f "$COMPOSE_FILE" ]; then
    run_silent "docker compose down -v" compose down -v --remove-orphans || true
  else
    local ids=()
    mapfile -t ids < <(as_root docker ps -aq --filter 'name=pluglms-' 2>/dev/null || true)
    if [ "${#ids[@]}" -gt 0 ]; then as_root docker rm -f "${ids[@]}" >/dev/null 2>&1 || true; fi
    mapfile -t ids < <(as_root docker volume ls -q --filter 'name=pluglms_' 2>/dev/null || true)
    if [ "${#ids[@]}" -gt 0 ]; then as_root docker volume rm -f "${ids[@]}" >/dev/null 2>&1 || true; fi
    mapfile -t ids < <(as_root docker network ls -q --filter 'name=pluglms' 2>/dev/null || true)
    if [ "${#ids[@]}" -gt 0 ]; then as_root docker network rm "${ids[@]}" >/dev/null 2>&1 || true; fi
  fi

  info "Removing the PlugLMS images and their pull cache ..."
  as_root docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null \
    | grep -F -e "${APP_IMAGE}:" -e "${TOOLS_IMAGE}:" -e "${DB_IMAGE%:*}:" \
    | while read -r img; do as_root docker rmi -f "$img" >/dev/null 2>&1 || true; done
  as_root docker image prune -f >/dev/null 2>&1 || true

  info "Removing the configuration and the global command ..."
  as_root rm -f /etc/nginx/sites-enabled/pluglms /etc/nginx/sites-available/pluglms
  if as_root nginx -t >/dev/null 2>&1; then
    as_root systemctl reload nginx >/dev/null 2>&1 || true
  fi
  if [ "$purge_backups" -eq 1 ]; then
    as_root rm -rf "$INSTALL_DIR"
    info "Database backups were deleted."
  elif [ -d "$BACKUP_DIR" ]; then
    local leftovers=()
    mapfile -t leftovers < <(find "$INSTALL_DIR" -mindepth 1 -maxdepth 1 ! -name backups 2>/dev/null || true)
    if [ "${#leftovers[@]}" -gt 0 ]; then as_root rm -rf "${leftovers[@]}"; fi
    info "Database backups were kept in ${BACKUP_DIR}."
  else
    as_root rm -rf "$INSTALL_DIR"
  fi
  as_root rm -f "$GLOBAL_CMD"
  info "PlugLMS was removed from this server."
  if [ "$purge_backups" -eq 0 ] && [ -d "$BACKUP_DIR" ]; then
    dim "Reinstall any time: curl -fsSL ${RAW_URL} | bash -s -- install"
  fi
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
  # Leftover damage from a full disk once left a broken script here and an
  # update then ran the wrong code; never trust the write without checking it.
  if ! bash -n "$SELF_PATH" || [ "$(read_script_version_header "$SELF_PATH" 2>/dev/null || true)" != "$new_version" ]; then
    fail "The script at ${SELF_PATH} failed verification after the update. Run the install one-liner instead."
  fi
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
  pluglms-deploy db <action>       Database operations: backup, restore, list,
                                   status, health, doctor, migrate (help: db help)
  pluglms-deploy restart           Restart the app
  pluglms-deploy mirrors <action>  Registry mirrors for slow networks: status,
                                   on [--mirror URL]... [--ghcr REGISTRY], off [--ghcr]
  pluglms-deploy uninstall         Remove PlugLMS completely (alias: remove);
                                   --purge-backups also deletes the backups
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
    local installed_tag="" running_tag=""
    installed_tag="$(env_get "$ENV_FILE" "IMAGE_TAG" 2>/dev/null || true)"
    running_tag="$(running_app_tag 2>/dev/null || true)"
    if [ -n "$installed_tag" ]; then
      printf '%b\n' "${C_BOLD}PlugLMS deploy v${SCRIPT_VERSION} · installed PlugLMS ${installed_tag} (running: ${running_tag:-unknown})${C_RESET}"
    else
      printf '%b\n' "${C_BOLD}PlugLMS deploy v${SCRIPT_VERSION}${C_RESET}"
    fi
    echo " 1) Install PlugLMS"
    echo " 2) Update PlugLMS"
    echo " 3) Status"
    echo " 4) Logs (Ctrl+C to stop)"
    echo " 5) Database (backup / restore / doctor)"
    echo " 6) Registry mirrors (change mirrors)"
    echo " 7) Restart"
    echo " 8) Update this deploy script"
    echo " 9) Remove PlugLMS (uninstall)"
    echo "10) Exit"
    local choice=""
    printf '%b' "${C_CYAN}Choose [1-10]: ${C_RESET}" >&"$PROMPT_FD"
    IFS= read -r choice <&"$PROMPT_FD" || exit 0
    case "$choice" in
      1) cmd_install ;;
      2) cmd_update ;;
      3) cmd_status ;;
      4) cmd_logs ;;
      5) db_menu ;;
      6) change_mirrors_menu ;;
      7) cmd_restart ;;
      8) cmd_self_update ;;
      9) cmd_uninstall ;;
      10) exit 0 ;;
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
    db)
      shift
      cmd_db "$@"
      ;;
    restart)
      cmd_restart
      ;;
    mirrors|change-mirrors)
      shift
      cmd_mirrors "$@"
      ;;
    remove|uninstall)
      shift
      cmd_uninstall "$@"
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
