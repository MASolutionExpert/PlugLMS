#!/usr/bin/env bash
# pluglms-deploy-version: 1.0.6
# =============================================================================
#  PlugLMS — one-line host installer and service menu (no Docker on the host)
#
#  Pipe-safe:  curl -fsSL <raw-url>/scripts/install.sh | sudo bash
#  Everything interactive reads from /dev/tty, never from stdin.
#
#  Menu on the server:  pluglms-deploy
#    1) Install   2) Update   3) Restart   4) Edit settings   5) Database tools
#    6) Remove    7) Update this menu   8) Mirrors   9) Logs   0) Exit
#
#  Flags: --dry-run | --offline /path/to/zip | --tag vX.Y.Z | --noninteractive
#  Non-interactive answers: export PLUGLMS_<NAME> (see docs/INSTALL.md).
#  Spec + evidence: docs/installer-profile.md. Docs: docs/INSTALL.md.
# =============================================================================
set -Eeuo pipefail
umask 027

SCRIPT_VERSION="1.0.6"

# Used before project.conf exists (piped mode: curl … | bash). Keep in sync
# with REPO_RAW_BASE in scripts/project.conf.
BOOTSTRAP_RAW_BASE="https://raw.githubusercontent.com/MASolutionExpert/PlugLMS/main"

# Pre-config default, only to locate an already installed scripts tree before
# project.conf is loaded; project.conf stays the authority afterwards.
INSTALL_DIR="${PLUGLMS_INSTALL_DIR:-/opt/pluglms}"

# ── Self path (works when piped, from a checkout, or via /usr/local/bin) ──────
# When piped, BASH_SOURCE is unset — SELF_PATH stays empty and the scripts
# tree is fetched below.
SELF_PATH=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SELF_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
fi

usage() {
  cat <<EOF
PlugLMS installer v${SCRIPT_VERSION}
Usage: [sudo] bash install.sh [options]

Options:
  --dry-run              Show what would run; change nothing.
  --offline <zip>        Install from a local release zip (no internet for source).
  --tag <vX.Y.Z>         Install/update to a fixed tag instead of the newest.
  --noninteractive       Never prompt; use PLUGLMS_* env answers + defaults.
  --version              Print the installer version.
  -h, --help             This help.

Environment answers: PLUGLMS_DOMAINS, PLUGLMS_TLS_MODE, PLUGLMS_TLS_EMAIL,
PLUGLMS_APP_PORT, PLUGLMS_DB_HOST/PORT/NAME/USER/PASSWORD, PLUGLMS_SOURCE_GIT,
PLUGLMS_OFFLINE_ZIP, PLUGLMS_NONINTERACTIVE=1, PLUGLMS_CONFIRM_DESTRUCTIVE=yes,
MIRROR_RUNTIME, MIRROR_APT_EXTRA, MIRROR_PKG. See docs/INSTALL.md.
EOF
}

OFFLINE_ZIP="${PLUGLMS_OFFLINE_ZIP:-}"
UPDATE_TAG="${UPDATE_TAG:-${PLUGLMS_TAG:-}}"
DRY_RUN="${PLUGLMS_DRY_RUN:-0}"
export DRY_RUN

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; export DRY_RUN ;;
    --noninteractive) export PLUGLMS_NONINTERACTIVE=1 NONINTERACTIVE=1 ;;
    --offline) OFFLINE_ZIP="$2"; shift ;;
    --tag) UPDATE_TAG="$2"; shift ;;
    --version) printf 'pluglms-deploy %s\n' "${SCRIPT_VERSION}"; exit 0 ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

# ── Locate the scripts tree (project.conf + lib/) ────────────────────────────
# 1) PLUGLMS_SCRIPTS_BASE (test / air-gapped override), 2) next to this file
# (a checkout), 3) the installed app (a standalone copy in /usr/local/bin),
# 4) piped (curl … | bash): a one-time download.
if [ -n "${PLUGLMS_SCRIPTS_BASE:-}" ] && [ -d "${PLUGLMS_SCRIPTS_BASE}/lib" ]; then
  SCRIPT_BASE="${PLUGLMS_SCRIPTS_BASE}"
elif [ -n "${SELF_PATH}" ] && [ -d "$(dirname "${SELF_PATH}")/lib" ]; then
  SCRIPT_BASE="$(dirname "${SELF_PATH}")"
elif [ -d "${INSTALL_DIR}/scripts/lib" ]; then
  SCRIPT_BASE="${INSTALL_DIR}/scripts"
else
  SCRIPT_BASE="$(mktemp -d "${TMPDIR:-/tmp}/pluglms-deploy.XXXXXX")"
  trap 'rm -rf "${SCRIPT_BASE}"' EXIT
  bootstrap_fetch() {
    # bootstrap_fetch <relative-path-under-scripts/> — runs before the libs are
    # loaded, so only plain curl/wget here (fetch_url does not exist yet).
    # The repo path is scripts/<rel>; the local layout drops the scripts/ part.
    local rel="$1"
    local remote="scripts/${rel}" dest="${SCRIPT_BASE}/${rel}"
    mkdir -p "$(dirname "${dest}")"
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL --retry 3 --connect-timeout 15 --max-time 120 -o "${dest}" "${BOOTSTRAP_RAW_BASE}/${remote}"
    else
      wget -q -T 15 -t 3 -O "${dest}" "${BOOTSTRAP_RAW_BASE}/${remote}"
    fi \
      || { rm -rf "${SCRIPT_BASE}"; printf '[x] Cannot download %s from %s/%s.\n' "${rel}" "${BOOTSTRAP_RAW_BASE}" "${remote}" >&2; exit 1; }
  }
  printf '[+] Piped run: fetching the installer modules…\n'
  bootstrap_fetch "project.conf"
  for mod in log run_silent prompts validation packages runtime secrets env \
             db env_setup nginx tls systemd health update; do
    bootstrap_fetch "lib/${mod}.sh"
  done
fi

# ── Libraries ─────────────────────────────────────────────────────────────────
# shellcheck source=scripts/project.conf
source "${SCRIPT_BASE}/project.conf"
# shellcheck source=scripts/lib/log.sh
source "${SCRIPT_BASE}/lib/log.sh"
# shellcheck source=scripts/lib/run_silent.sh
source "${SCRIPT_BASE}/lib/run_silent.sh"
# shellcheck source=scripts/lib/prompts.sh
source "${SCRIPT_BASE}/lib/prompts.sh"
# shellcheck source=scripts/lib/validation.sh
source "${SCRIPT_BASE}/lib/validation.sh"
# shellcheck source=scripts/lib/packages.sh
source "${SCRIPT_BASE}/lib/packages.sh"
# shellcheck source=scripts/lib/runtime.sh
source "${SCRIPT_BASE}/lib/runtime.sh"
# shellcheck source=scripts/lib/secrets.sh
source "${SCRIPT_BASE}/lib/secrets.sh"
# shellcheck source=scripts/lib/env.sh
source "${SCRIPT_BASE}/lib/env.sh"
# shellcheck source=scripts/lib/db.sh
source "${SCRIPT_BASE}/lib/db.sh"
# shellcheck source=scripts/lib/env_setup.sh
source "${SCRIPT_BASE}/lib/env_setup.sh"
# shellcheck source=scripts/lib/nginx.sh
source "${SCRIPT_BASE}/lib/nginx.sh"
# shellcheck source=scripts/lib/tls.sh
source "${SCRIPT_BASE}/lib/tls.sh"
# shellcheck source=scripts/lib/systemd.sh
source "${SCRIPT_BASE}/lib/systemd.sh"
# shellcheck source=scripts/lib/health.sh
source "${SCRIPT_BASE}/lib/health.sh"
# shellcheck source=scripts/lib/update.sh
source "${SCRIPT_BASE}/lib/update.sh"

# ── Crash trap: one clear line + log pointer instead of a raw stack ──────────
on_error() {
  # Defaults keep the trap safe before log.sh has loaded (piped bootstrap).
  local rc=$? line=$1 cmd=$2
  printf '%b[x]%b Failed at line %s: %s (exit %s)\n' "${C_RED:-}" "${C_RESET:-}" "${line}" "${cmd}" "${rc}" >&2
  if [ -n "${INSTALL_LOG:-}" ]; then
    log_file "FAILED line ${line}: ${cmd} (exit ${rc})"
    [ -f "${INSTALL_LOG}" ] && printf '    Log: %s\n' "${INSTALL_LOG}" >&2
  fi
  exit "${rc}"
}
trap 'on_error ${LINENO} "${BASH_COMMAND}"' ERR

require_root() {
  [ "$(id -u)" -eq 0 ] || die "Run as root: 'sudo bash install.sh' (or 'curl … | sudo bash')."
}

run_hooks() {
  # run_hooks <stage> — source optional user hooks (installed copy, then repo).
  local stage="$1" hook
  for hook in "${INSTALL_DIR}/scripts/hooks/${stage}.sh" \
              "$(dirname "${SELF_PATH:-/x}")/scripts/hooks/${stage}.sh"; do
    [ -f "${hook}" ] || continue
    info "Hook: ${hook}"
    # shellcheck disable=SC1090
    source "${hook}" || warn "Hook ${hook} returned $?."
  done
  return 0
}

# ── Phase 0: preflight (§3.1) ────────────────────────────────────────────────
preflight() {
  step "Preflight"
  require_root
  info "pluglms-deploy v${SCRIPT_VERSION}; targets: Debian 12 / Ubuntu 22.04 / 24.04."
  if detect_distro; then
    info "Distro: ${DISTRO_ID} ${DISTRO_VERSION}."
  else
    die "Unsupported distro (${DISTRO_ID:-unknown} ${DISTRO_VERSION:-?}). Supported: Debian 12, Ubuntu 22.04, 24.04."
  fi
  case "$(uname -m)" in
    x86_64|aarch64) info "Architecture: $(uname -m)." ;;
    *) die "Unsupported architecture: $(uname -m) (need x86_64 or arm64)." ;;
  esac
  if ! curl -fsSI --max-time 10 "${REPO_URL}" >/dev/null 2>&1 \
     && ! wget -q -T 10 --spider "${REPO_URL}" >/dev/null 2>&1; then
    if [ -n "${OFFLINE_ZIP}" ]; then
      warn "No internet — continuing in offline mode (${OFFLINE_ZIP})."
    else
      die "No internet access. Set mirrors (MIRROR_RUNTIME / MIRROR_APT_EXTRA / MIRROR_PKG) or use --offline <zip>."
    fi
  else
    info "Internet: OK."
  fi
  local avail_gb ram_mb
  avail_gb="$(df -BG --output=avail / | tail -1 | tr -dc '0-9')"
  ram_mb="$(free -m | awk '/^Mem:/{print $2}')"
  [ "${avail_gb}" -ge 5 ] || die "Only ${avail_gb}GB free on / — need at least 5GB (build + dependencies)."
  [ "${ram_mb}" -ge 1024 ] || die "Only ${ram_mb}MB RAM — Next.js needs at least 1GB (2GB recommended)."
  info "Resources: ${avail_gb}GB free, ${ram_mb}MB RAM."
  if ! port_free "${APP_PORT}" && [ -z "${PLUGLMS_APP_PORT:-}" ]; then
    warn "Port ${APP_PORT} is busy — pick another port in the questions."
  fi
  info "Preflight passed."
}

# ── Questions (§3.2) — defaults from project.conf and an existing .env ────────
questions() {
  step "Questions"
  [ "${DRY_RUN:-0}" = "1" ] && info "Dry run: defaults are used; nothing will be changed."
  if ask_yes_no "Install from a git tag (recommended)? Answer no for a local zip (offline)." y PLUGLMS_SOURCE_GIT; then
    SOURCE_MODE=git
  else
    SOURCE_MODE=zip
    ask "OFFLINE_ZIP" "Path to the release zip" "${OFFLINE_ZIP:-}" is_path
  fi

  ask "DOMAINS" "Domain(s) for the panel (comma-separated; empty = use the server IP)" "${PLUGLMS_DOMAINS:-}"
  if [ -n "${DOMAINS}" ]; then
    is_domain_list "${DOMAINS}" || die "Invalid domain list: ${DOMAINS}"
    PUBLIC_HOST="$(first_domain "${DOMAINS}")"
  else
    PUBLIC_HOST="$(detect_public_ip)"
  fi
  tls_ask_mode
  [ "${TLS_MODE}" = "letsencrypt" ] && ask "TLS_EMAIL" "Email for certificate notices (empty = none)" "-" is_email

  if ! port_free "${APP_PORT}" && [ -z "${PLUGLMS_APP_PORT:-}" ]; then
    warn "Port ${APP_PORT} is busy — the default below is the first free port."
    APP_PORT="$(first_free_port "${APP_PORT}")"
  fi
  ask "APP_PORT" "Internal app port" "${APP_PORT}" is_port
  export APP_PORT
  # Read by the runtime/nginx/systemd libraries when sourced (SC2034: cross-file).
  # shellcheck disable=SC2034
  PROCESSES="app|exec node node_modules/next/dist/bin/next start -p ${APP_PORT}|${INSTALL_DIR}|${APP_PORT}"

  info "Database: PostgreSQL (the only engine in this project)."
  # DB_HOST/PORT/NAME/USER are assigned dynamically by ask (SC2153).
  # shellcheck disable=SC2153
  ask "DB_HOST" "Database host" "${DB_HOST}"
  # DB_PORT/DB_NAME/DB_USER are assigned dynamically by ask (SC2153).
  # shellcheck disable=SC2153
  ask "DB_PORT" "Database port" "${DB_PORT}" is_port
  # shellcheck disable=SC2153
  ask "DB_NAME" "Database name" "${DB_NAME}" is_identifier
  # shellcheck disable=SC2153
  ask "DB_USER" "Database user" "${DB_USER}" is_identifier
  if [ -s "${ENV_FILE}" ] && env_has "POSTGRES_PASSWORD" && [ -z "${PLUGLMS_DB_PASSWORD:-}" ]; then
    DB_PASSWORD="$(env_get "POSTGRES_PASSWORD")"
    info "Database password: kept from the existing .env."
  else
    ask_secret "DB_PASSWORD" "Database password (empty = generate)"
    if [ -z "${DB_PASSWORD}" ]; then
      DB_PASSWORD="$(gen_secret b64url24)"
      info "Database password: generated."
    elif ! is_db_password "${DB_PASSWORD}"; then
      warn "Your password failed the policy (${REPLY_HINT}); a safe one was generated."
      DB_PASSWORD="$(gen_secret b64url24)"
    fi
  fi
  mask_register "${DB_PASSWORD}"

  if [ -s "${ENV_FILE}" ] && env_has "SUPER_ADMIN_USERNAME"; then
    SUPERADMIN_USER="$(env_get "SUPER_ADMIN_USERNAME")"
    info "Super admin: ${SUPERADMIN_USER} (kept from .env)."
  else
    ask "SUPERADMIN_USER" "Super-admin username" "superadmin"
  fi
  if ask_yes_no "Restore a database backup file now? (skip on first install)" n PLUGLMS_RESTORE_NOW; then
    ask "RESTORE_FILE" "Path to the .sql backup" "-" is_path
  else
    RESTORE_FILE=""
  fi
  info "Answers collected."
}
source_fetch() {
  # source_fetch — put the app source into INSTALL_DIR (git tag or local zip).
  mkdir -p "${INSTALL_DIR}" "${LOG_DIR}" "${DATA_DIR}"
  if [ "${SOURCE_MODE}" = "zip" ]; then
    [ -f "${OFFLINE_ZIP}" ] || die "Offline zip not found: ${OFFLINE_ZIP}"
    info "Unpacking ${OFFLINE_ZIP} into ${INSTALL_DIR}…"
    local tmp; tmp="$(mktemp -d)"
    unzip -q "${OFFLINE_ZIP}" -d "${tmp}"
    # Releases zip the repo as <repo>-<tag>/; find the inner folder.
    local inner; inner="$(find "${tmp}" -mindepth 1 -maxdepth 1 -type d | head -1)"
    [ -n "${inner}" ] || die "The zip does not contain a source folder."
    rsync -a --delete \
      --exclude '.env' --exclude 'data/' --exclude 'logs/' --exclude 'node_modules/' \
      "${inner}/" "${INSTALL_DIR}/"
    rm -rf "${tmp}"
  else
    local tag="${UPDATE_TAG:-$(update_target)}"
    [ -n "${tag}" ] || die "No tags found on ${REPO_URL}. Use --tag or an offline zip."
    if [ -d "${INSTALL_DIR}/.git" ]; then
      update_fetch_source "${tag}" || die "Fetching ${tag} failed."
    else
      info "Cloning ${REPO_URL} (${tag})…"
      install_clone_source "${tag}" \
        || die "Cloning ${REPO_URL} (${tag}) failed — see the git errors above."
    fi
  fi
  [ -f "${INSTALL_DIR}/package.json" ] || die "No package.json in ${INSTALL_DIR} — wrong source?"
  info "Source ready: v$(installed_version) in ${INSTALL_DIR}."
}

install_admin_credential() {
  # install_admin_credential — §5: the password exists only as its encrypted
  # form; generate once, encrypt via the repo helper, print-once, never log.
  if env_has "SUPER_ADMIN_PASSWORD_ENCRYPTED"; then
    info "Super-admin password: already configured (kept)."
    return 0
  fi
  if [ -n "${PLUGLMS_SUPER_ADMIN_PASSWORD:-}" ]; then
    SUPERADMIN_PASS="${PLUGLMS_SUPER_ADMIN_PASSWORD}"
  else
    SUPERADMIN_PASS="$(gen_secret b64url24)"
  fi
  mask_register "${SUPERADMIN_PASS}"
  # The helper is a plain node process: it reads SETTINGS_ENCRYPTION_KEY from
  # the environment and never loads .env itself (regression: the piped install
  # path does not export .env, so the helper always failed with "SETTINGS_
  # ENCRYPTION_KEY is not configured"). The key is passed explicitly from .env
  # and registered for masking (it would otherwise appear in the failure line).
  local enc_key
  enc_key="$(env_get SETTINGS_ENCRYPTION_KEY)"
  [ -n "${enc_key}" ] || die "SETTINGS_ENCRYPTION_KEY is missing from ${ENV_FILE}."
  mask_register "${enc_key}"
  local out
  out="$(cd "${INSTALL_DIR}" && run_silent "encrypt admin password" \
    env SETTINGS_ENCRYPTION_KEY="${enc_key}" \
    NEW_SUPER_ADMIN_PASSWORD="${SUPERADMIN_PASS}" "$(node_bin)" \
    scripts/rotate-super-admin-password.js --encrypt-only)" \
    || die "Encrypting the super-admin password failed."
  local payload="${out#*ENCRYPTED=}"
  payload="${payload%%$'\n'*}"
  [ -n "${payload}" ] || die "The password helper printed no ENCRYPTED payload."
  env_set "SUPER_ADMIN_PASSWORD_ENCRYPTED" "${payload}"
  ADMIN_PASSWORD_ONCE="${SUPERADMIN_PASS}"
}

install_now() {
  # install_now — full flow, in the prompt's order (§3).
  INSTALL_STARTED=$(date +%s)
  banner "${APP_DISPLAY_NAME} — install"
  preflight
  run_hooks pre_install
  questions
  step "Packages"
  apt_install_missing ca-certificates curl wget gnupg unzip rsync git \
    postgresql postgresql-contrib nginx openssl
  step "Node.js runtime"
  install_node
  step "Service user"
  create_service_user
  step "Application source"
  source_fetch
  # Used by env_setup.sh (template copy) — cross-file global.
  # shellcheck disable=SC2034
  SOURCE_DIR="${INSTALL_DIR}"
  step "Environment file (.env)"
  env_ensure_file || true
  DATABASE_URL="$(build_database_url "${DB_HOST}" "${DB_PORT}" "${DB_NAME}" "${DB_USER}" "${DB_PASSWORD}")"
  env_write_core "${APP_PORT}" "${DB_HOST}" "${DB_PORT}" "${DB_NAME}" "${DB_USER}" production
  if [ "${DB_HOST}" = "127.0.0.1" ] || [ "${DB_HOST}" = "localhost" ]; then
    step "PostgreSQL database"
    apt_install_missing postgresql postgresql-contrib
    systemctl enable --now postgresql >/dev/null 2>&1 || true
    db_provision "${DB_NAME}" "${DB_USER}" "${DB_PASSWORD}"
  else
    step "Database connection (remote)"
    db_test_connection "${DATABASE_URL}" || die "Cannot reach PostgreSQL at ${DB_HOST}:${DB_PORT} as ${DB_USER}."
    info "Remote PostgreSQL reachable."
  fi
  [ -n "${RESTORE_FILE}" ] && db_restore "${RESTORE_FILE}"
  step "Build"
  # BUILD_COMMANDS may hold shell syntax (&&) and runs via bash -c (project.conf).
  ( cd "${INSTALL_DIR}" && run_silent "install deps + build" bash -c "${BUILD_COMMANDS}" ) \
    || die "Install/build failed. On a 1GB server this is usually memory — add swap and re-run."
  run_hooks post_build
  step "Secrets"
  env_write_secrets
  # Keep .env and the DB password in sync (§5 precedence).
  env_set "POSTGRES_PASSWORD" "${DB_PASSWORD}"
  env_set "DATABASE_URL" "${DATABASE_URL}"
  env_set "SUPER_ADMIN_USERNAME" "${SUPERADMIN_USER}"
  install_admin_credential
  env_write_optional
  # Regression: the first install never created the schema or the super admin
  # (only the update flow ran migrate + seed), so the app started on an empty
  # database. Run both after the secrets are written (the seed needs the
  # encrypted super-admin password) and before the first start.
  step "Database schema and seed"
  db_migrate
  db_seed
  step "Ownership and systemd"
  chown_app
  unit_write
  step "nginx (HTTP first)"
  apt_install_missing nginx
  nginx_write_site "${APP_PORT}" "${PUBLIC_HOST}"
  nginx_test
  nginx_reload
  if [ -n "${DOMAINS}" ] && [ "${TLS_MODE}" != "http" ]; then
    step "TLS (${TLS_MODE})"
    tls_activate "${DOMAINS}"
  fi
  step "Global command and first start"
  install_global_command
  svc_start
  if wait_health; then
    local mins=$(( ($(date +%s) - INSTALL_STARTED) / 60 ))
    local scheme="http" port_suffix=""
    if [ -n "${DOMAINS}" ] && [ "${TLS_MODE}" != "http" ]; then scheme="https"; fi
    [ "${APP_PORT}" = "80" ] || [ "${APP_PORT}" = "443" ] || port_suffix=":${APP_PORT}"
    success_frame "${APP_DISPLAY_NAME} is up" \
      "URL: ${scheme}://${PUBLIC_HOST}${port_suffix}" \
      "Super admin: ${SUPERADMIN_USER}" \
      "Password (printed once, never logged): ${ADMIN_PASSWORD_ONCE:-<from .env>}" \
      "App dir: ${INSTALL_DIR}   Env: ${ENV_FILE}   Log: ${INSTALL_LOG}" \
      "Manage anytime: ${GLOBAL_COMMAND}" \
      "Took about ${mins} minute(s)."
    log_file "INSTALL OK (dry-run=${DRY_RUN})"
  else
    health_report_failure
    die "The app is not healthy yet. Fix the cause and run 'pluglms-deploy' → 3 (Restart)."
  fi
  run_hooks post_install
}

install_global_command() {
  # install_global_command — copy this script to /usr/local/bin/pluglms-deploy.
  if [ -n "${SELF_PATH}" ] && [ "${SELF_PATH}" != "${GLOBAL_COMMAND}" ]; then
    install -m 755 "${SELF_PATH}" "${GLOBAL_COMMAND}"
  else
    fetch_url "${REPO_RAW_BASE}/scripts/install.sh" "${GLOBAL_COMMAND}"
    chmod 755 "${GLOBAL_COMMAND}"
  fi
  info "Global command installed: ${GLOBAL_COMMAND}"
}

# ── Menu actions ──────────────────────────────────────────────────────────────
load_env_file() {
  # Load .env into this shell (DATABASE_URL etc.); secrets stay masked in logs.
  [ -f "${ENV_FILE}" ] || return 0
  local line key value
  while IFS= read -r line; do
    case "${line}" in ''|'#'*) continue ;; esac
    key="${line%%=*}"; value="${line#*=}"
    value="${value#\"}"; value="${value%\"}"
    value="${value#\"}"; value="${value%\"}"
    case "${key}" in *PASSWORD*|*SECRET*|*KEY*|*PEPPER*|*ENCRYPTED*) mask_register "${value}" ;; esac
    [ -n "${!key:-}" ] || export "${key}=${value}"
  done < "${ENV_FILE}"
}

menu_install()    { load_env_file; install_now; }
menu_update() {
  require_root; load_env_file
  confirm_danger "Update ${APP_DISPLAY_NAME} now?" || return 0
  run_hooks pre_update
  UPDATE_TAG="${UPDATE_TAG:-$(update_target)}"
  update_do "${UPDATE_TAG}"
  install_global_command
  run_hooks post_update
}
menu_restart() {
  require_root
  [ -f "/etc/systemd/system/${APP_NAME}.service" ] || die "Not installed yet — run the installer first."
  info "Restarting ${APP_NAME}…"
  svc_restart
  if wait_health 60; then info "Restarted and healthy."; else health_report_failure; return 1; fi
}
menu_settings() {
  # Edit settings: protected values open an editor; secrets change in-app.
  [ -f "${ENV_FILE}" ] || die "No .env yet — run the installer first."
  info "Opening ${ENV_FILE} in an editor (values stay on the server; mode 0600)."
  local ed="${EDITOR:-}"
  [ -n "${ed}" ] || ed="$(command -v nano || command -v vim || command -v vi)"
  if ask_tty_editor "${ed}" "${ENV_FILE}"; then
    info "Validating the new values…"
    load_env_file
    svc_reload_env
    if wait_health 60; then info "New settings are live."; else health_report_failure; fi
  else
    warn "No editor available: install one (apt install nano) or set EDITOR."
  fi
}
ask_tty_editor() { "$1" "$2" < "$(tty_in)"; }
menu_db() {
  load_env_file
  printf '    1) Backup now\n    2) Restore from a backup file\n    3) Run migrations\n    4) Re-run seed\n    5) List backups\n'
  local choice=""; IFS= read -r choice < "$(tty_in)" || choice=""
  case "${choice}" in
    1)
      local f
      f="${BACKUP_DIR}/manual-$(date +%Y%m%d-%H%M%S).sql"
      db_backup "${f}" && info "Backup: ${f}"
      ;;
    2) ask "RESTORE_FILE" "Backup file to restore" "$(latest_backup)" is_path
       confirm_danger "Restore replaces the current data in ${DB_NAME:-pluglms}?" && db_restore "${RESTORE_FILE}" ;;
    3) db_migrate ;;
    4) db_seed ;;
    5) db_list_backups | while IFS= read -r b; do printf '    %s\n' "${b}"; done ;;
    *) warn "Cancelled." ;;
  esac
}
menu_remove() {
  require_root
  confirm_danger "Remove ${APP_DISPLAY_NAME} completely (app dir, service, nginx site)? The database is kept unless you also answer yes below." \
    || return 0
  svc_stop
  systemctl disable "${APP_NAME}.service" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/${APP_NAME}.service"; systemctl daemon-reload
  nginx_remove_site; nginx_test; nginx_reload
  if ask_yes_no "Also delete the PostgreSQL database '${DB_NAME}'? (irreversible without a backup)" n PLUGLMS_DROP_DB; then
    psql_admin "DROP DATABASE IF EXISTS $(sql_quote_ident "${DB_NAME:-pluglms}");" || warn "Dropping the database failed."
    info "Database dropped."
  else
    info "Database kept (you can restore it into a new install)."
  fi
  if ask_yes_no "Also delete the app directory ${INSTALL_DIR} (includes ${BACKUP_DIR} backups)?" n PLUGLMS_DELETE_DIR; then
    rm -rf "${INSTALL_DIR}"; info "${INSTALL_DIR} deleted."
  fi
  rm -f "${GLOBAL_COMMAND}"; info "${GLOBAL_COMMAND} removed."
  success_frame "Removal complete" "Data you kept: database (unless dropped) and files you did not delete."
}
menu_mirrors() {
  info "Mirrors apply to THIS run only. Export them for automation."
  ask "MIRROR_RUNTIME" "Node runtime mirror (nodejs.org/dist-compatible, empty = default)" "${MIRROR_RUNTIME:-}"
  ask "MIRROR_APT_EXTRA" "Extra apt mirror line (empty = default repos)" "${MIRROR_APT_EXTRA:-}"
  ask "MIRROR_PKG" "Package mirror for offline .deb/.zip files (empty = none)" "${MIRROR_PKG:-}"
  export MIRROR_RUNTIME MIRROR_APT_EXTRA MIRROR_PKG
  info "Set for this run. To persist, add to /etc/environment or the unit calling the installer."
}
menu_logs() {
  printf '    1) Installer log (%s)\n    2) App logs (journalctl -f)\n' "${INSTALL_LOG}"
  local choice=""; IFS= read -r choice < "$(tty_in)" || choice=""
  case "${choice}" in
    1) tail -n 80 "${INSTALL_LOG}" 2>/dev/null || warn "No installer log yet." ;;
    2) journalctl -u "${APP_NAME}.service" -n 50 --no-pager 2>/dev/null \
         || warn "No service logs yet." ;;
    *) warn "Cancelled." ;;
  esac
}

menu() {
  while :; do
    printf '\n%b%s%b\n' "${C_BOLD}" "${APP_DISPLAY_NAME} — service menu (v${SCRIPT_VERSION})" "${C_RESET}"
    printf '  1) Install   2) Update   3) Restart   4) Edit settings   5) Database tools\n'
    printf '  6) Remove    7) Update this menu   8) Mirrors   9) Logs   0) Exit\n'
    local choice=""; IFS= read -r choice < "$(tty_in)" || choice="0"
    case "${choice}" in
      1) menu_install ;; 2) menu_update ;; 3) menu_restart ;; 4) menu_settings ;;
      5) menu_db ;; 6) menu_remove ;; 7) menu_self_update ;; 8) menu_mirrors ;;
      9) menu_logs ;; 0) exit 0 ;;
      *) warn "Pick 0-9." ;;
    esac
  done
}

main() {
  mkdir -p "$(dirname "${INSTALL_LOG}")" 2>/dev/null || true
  banner "${APP_DISPLAY_NAME} installer v${SCRIPT_VERSION}"
  if [ -t 0 ] && [ $# -eq 0 ]; then
    # Interactive TTY without flags: show the menu (the installed command form).
    menu
  else
    install_now
  fi
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
fi
