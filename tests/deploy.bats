# Tests for scripts/deploy.sh (pure functions + smoke).
# Run: bats tests/deploy.bats

SCRIPT_PATH="${BATS_TEST_DIRNAME}/../scripts/deploy.sh"

# Source the script in library mode inside a subshell and run a snippet.
lib() {
  PLUGLMS_DEPLOY_LIB_ONLY=1 bash -c "source '${SCRIPT_PATH}'; $1"
}

@test "line 2 carries the pluglms-deploy-version marker" {
  local marker
  marker="$(sed -n '2s/^# pluglms-deploy-version: //p' "${SCRIPT_PATH}")"
  [ -n "$marker" ]
  [[ "$marker" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

@test "SCRIPT_VERSION matches the line-2 marker" {
  marker="$(sed -n '2s/^# pluglms-deploy-version: //p' "${SCRIPT_PATH}")"
  version="$(lib 'printf "%s" "$SCRIPT_VERSION"')"
  [ "$marker" = "$version" ]
}

@test "strip_v removes a leading v" {
  out="$(lib 'strip_v v0.2.0-alpha.31')"
  [ "$out" = "0.2.0-alpha.31" ]
  out="$(lib 'strip_v 1.2.3')"
  [ "$out" = "1.2.3" ]
}

@test "read_script_version_header reads the marker" {
  out="$(lib "read_script_version_header '${SCRIPT_PATH}'")"
  [[ "$out" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

@test "env_get and env_set round-trip" {
  f="$(mktemp)"
  lib "env_set '${f}' FOO bar"
  out="$(lib "env_get '${f}' FOO")"
  [ "$out" = "bar" ]
  # replace keeps other lines and comments
  printf 'A=1\n# note=keep\nB=2\n' > "$f"
  lib "env_set '${f}' A changed"
  grep -q '^A=changed$' "$f"
  grep -q '^# note=keep$' "$f"
  grep -q '^B=2$' "$f"
  rm -f "$f"
}

@test "env_set appends a missing key and keeps values containing =" {
  f="$(mktemp)"
  printf 'A=1\n' > "$f"
  lib "env_set '${f}' NEW 'payload==abc'"
  grep -q '^NEW=payload==abc$' "$f"
  grep -q '^A=1$' "$f"
  rm -f "$f"
}

@test "mask_text hides registered secrets" {
  out="$(lib 'register_secret hunter2; register_secret s3cret; mask_text "pw=hunter2 and s3cret here"')"
  [ "$out" = "pw=**** and **** here" ]
}

@test "gen_secret produces the requested hex length" {
  out="$(lib 'gen_secret 32')"
  [ "${#out}" -eq 64 ]
  [[ "$out" =~ ^[0-9a-f]+$ ]]
}

@test "version_gt compares versions" {
  run lib 'version_gt 0.2.0-alpha.31 0.2.0-alpha.30'
  [ "$status" -eq 0 ]
  run lib 'version_gt 0.2.0-alpha.30 0.2.0-alpha.31'
  [ "$status" -ne 0 ]
  run lib 'version_gt 0.2.0-alpha.31 0.2.0-alpha.31'
  [ "$status" -ne 0 ]
}

@test "version_gt ranks a release above its own prereleases (semver)" {
  # 0.2.1 > 0.2.1-alpha.15: a server on the last prerelease updates to the
  # stable of the same number (the update check must never call that
  # state "already on the newest release").
  run lib 'version_gt 0.2.1 0.2.1-alpha.15'
  [ "$status" -eq 0 ]
  run lib 'version_gt 0.2.1-alpha.15 0.2.1'
  [ "$status" -ne 0 ]
  run lib 'version_gt 0.2.1 v0.2.1-alpha.15'
  [ "$status" -eq 0 ]
  run lib 'version_gt 0.2.2-alpha.1 0.2.1'
  [ "$status" -eq 0 ]
  run lib 'version_gt 0.2.1 0.2.2-alpha.1'
  [ "$status" -ne 0 ]
  run lib 'version_gt 0.2.1 0.2.0'
  [ "$status" -eq 0 ]
  run lib 'version_gt 0.2.1 0.1.9'
  [ "$status" -eq 0 ]
  run lib 'version_gt 1.0.0-rc.2 1.0.0-beta.3'
  [ "$status" -eq 0 ]
  run lib 'version_gt 1.0.0-rc.2 1.0.0-rc.1'
  [ "$status" -eq 0 ]
  run lib 'version_gt 1.0.0-beta.3 1.0.0-rc.2'
  [ "$status" -ne 0 ]
}

@test "fetch_latest_tag picks the semver-newest of the recent releases" {
  stub='curl() { printf "%s" "[{""tag_name"":""v0.2.1""},{""tag_name"":""v0.2.1-alpha.15""},{""tag_name"":""v0.2.0""}]"; }'
  out="$(lib "$stub; fetch_latest_tag")"
  [ "$out" = "v0.2.1" ]
  stub='curl() { printf "%s" "[{""tag_name"":""v0.2.2-alpha.1""},{""tag_name"":""v0.2.1""}]"; }'
  out="$(lib "$stub; fetch_latest_tag")"
  [ "$out" = "v0.2.2-alpha.1" ]
}

@test "write_env_file creates a complete .env with strong secrets" {
  d="$(mktemp -d)"
  lib "write_env_file '${d}'"
  f="${d}/.env"
  [ -f "$f" ]
      for key in IMAGE_TAG POSTGRES_USER POSTGRES_PASSWORD APP_PORT APP_ORIGIN \
               JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER \
               SUPER_ADMIN_USERNAME SMS_PROVIDER ALLOW_CONSOLE_SMS \
               MAINTENANCE_ENABLED MAINTENANCE_INTERVAL_HOURS MAINTENANCE_DRY_RUN \
               EXAM_ATTEMPT_RETENTION_DAYS; do
    grep -q "^${key}=" "$f"
  done
  [ "$(grep '^JWT_ACCESS_SECRET=' "$f" | cut -d= -f2- | tr -d '\n' | wc -c)" -eq 64 ]
  [ "$(grep '^SETTINGS_ENCRYPTION_KEY=' "$f" | cut -d= -f2- | tr -d '\n' | wc -c)" -eq 64 ]
  # existing secrets are kept on a second run
  first="$(grep '^POSTGRES_PASSWORD=' "$f")"
  lib "write_env_file '${d}'"
  second="$(grep '^POSTGRES_PASSWORD=' "$f")"
  [ "$first" = "$second" ]
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "write_compose_file pins images and waits for migrate" {
  d="$(mktemp -d)"
  lib "write_compose_file '${d}'"
  f="${d}/docker-compose.yml"
  grep -q 'image: ${DB_IMAGE}' "$f"
  grep -q 'image: ${APP_IMAGE}:${IMAGE_TAG}' "$f"
  grep -q 'image: ${TOOLS_IMAGE}:${IMAGE_TAG}' "$f"
  grep -q 'service_completed_successfully' "$f"
  grep -q 'service_healthy' "$f"
  grep -q '"${APP_BIND}${APP_PORT}:8080"' "$f"
  grep -q 'pg_isready' "$f"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "env template and upgrade path both provide APP_IMAGE" {
  d="$(mktemp -d)"
  lib "write_env_file '${d}'"
  grep -q '^APP_IMAGE=ghcr.io/' "${d}/.env"
  printf 'IMAGE_TAG=latest\n' > "${d}/.env"
  lib "write_env_file '${d}'"
  grep -q '^APP_IMAGE=ghcr.io/' "${d}/.env"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "old .env with ALLOW_CONSOLE_SMS=false and the console driver is repaired to true" {
  d="$(mktemp -d)"
  printf 'SMS_PROVIDER=console\nALLOW_CONSOLE_SMS=false\n' > "${d}/.env"
  lib "write_env_file '${d}'"
  grep -q '^SMS_PROVIDER=console$' "${d}/.env"
  grep -q '^ALLOW_CONSOLE_SMS=true$' "${d}/.env"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "unknown SMS provider and unusable booleans are normalized" {
  d="$(mktemp -d)"
  printf 'SMS_PROVIDER=twilio\nALLOW_CONSOLE_SMS=yes\nMAINTENANCE_ENABLED=maybe\nMAINTENANCE_DRY_RUN=1\n' > "${d}/.env"
  lib "write_env_file '${d}'"
  grep -q '^SMS_PROVIDER=console$' "${d}/.env"
  grep -q '^ALLOW_CONSOLE_SMS=true$' "${d}/.env"
  grep -q '^MAINTENANCE_ENABLED=true$' "${d}/.env"
  grep -q '^MAINTENANCE_DRY_RUN=false$' "${d}/.env"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "kavenegar keeps ALLOW_CONSOLE_SMS=false" {
  d="$(mktemp -d)"
  printf 'SMS_PROVIDER=kavenegar\nKAVENEGAR_API_KEY=abc123\nALLOW_CONSOLE_SMS=false\n' > "${d}/.env"
  lib "write_env_file '${d}'"
  grep -q '^SMS_PROVIDER=kavenegar$' "${d}/.env"
  grep -q '^ALLOW_CONSOLE_SMS=false$' "${d}/.env"
  grep -q '^KAVENEGAR_API_KEY=abc123$' "${d}/.env"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "unusable JOIN_LINK_TTL_HOURS and APP_ORIGIN are repaired" {
  d="$(mktemp -d)"
  printf 'JOIN_LINK_TTL_HOURS=soon\nAPP_ORIGIN=not-a-url\nAPP_PORT=9000\n' > "${d}/.env"
  lib "write_env_file '${d}'"
  grep -q '^JOIN_LINK_TTL_HOURS=72$' "${d}/.env"
  grep -q '^APP_ORIGIN=http://localhost:9000$' "${d}/.env"
  grep -q '^APP_PORT=9000$' "${d}/.env"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "valid operator values survive the boot-safety repair" {
  d="$(mktemp -d)"
  printf 'JOIN_LINK_TTL_HOURS=48\nAPP_ORIGIN=https://lms.example.com\nALLOW_CONSOLE_SMS=true\nSMS_PROVIDER=kavenegar\n' > "${d}/.env"
  lib "write_env_file '${d}'"
  grep -q '^JOIN_LINK_TTL_HOURS=48$' "${d}/.env"
  grep -q '^APP_ORIGIN=https://lms.example.com$' "${d}/.env"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "compose file passes the maintenance settings to the app" {
  d="$(mktemp -d)"
  lib "write_compose_file '${d}'"
  f="${d}/docker-compose.yml"
  grep -q 'MAINTENANCE_ENABLED: ' "$f"
  grep -q 'MAINTENANCE_INTERVAL_HOURS: ' "$f"
  grep -q 'MAINTENANCE_DRY_RUN: ' "$f"
  grep -q 'EXAM_ATTEMPT_RETENTION_DAYS: ' "$f"
  chmod -R u+w "$d" && rm -rf "$d"
}

# Charter section 10.1: every variable the application reads must exist in the
# fresh .env template, in the compose environment map and in .env.example. The
# lists here must be extended when the application reads a new variable.
APP_ENV_KEYS=(
  APP_ORIGIN JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER
  SUPER_ADMIN_USERNAME SUPER_ADMIN_PHONE
  SMS_PROVIDER ALLOW_CONSOLE_SMS KAVENEGAR_API_KEY KAVENEGAR_SENDER
  PLUGNMEET_BASE_URL PLUGNMEET_API_KEY PLUGNMEET_API_SECRET
  JOIN_LINK_TTL_HOURS
  MAINTENANCE_ENABLED MAINTENANCE_INTERVAL_HOURS MAINTENANCE_DRY_RUN
  EXAM_ATTEMPT_RETENTION_DAYS
)

@test "contract: every app variable exists in the fresh .env template" {
  d="$(mktemp -d)"
  lib "write_env_file '${d}'"
  f="${d}/.env"
  for key in "${APP_ENV_KEYS[@]}"; do
    grep -q "^${key}=" "$f" || { echo "missing in .env template: $key"; return 1; }
  done
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "contract: every app variable is passed to the compose app service" {
  d="$(mktemp -d)"
  lib "write_compose_file '${d}'"
  f="${d}/docker-compose.yml"
  for key in "${APP_ENV_KEYS[@]}"; do
    grep -q "^      ${key}: " "$f" || { echo "missing in compose app env: $key"; return 1; }
  done
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "contract: every app variable is documented in .env.example" {
  for key in "${APP_ENV_KEYS[@]}"; do
    grep -q "^${key}=" .env.example || { echo "missing in .env.example: $key"; return 1; }
  done
}

@test "contract: dead variables are not in the template or the compose app env" {
  d="$(mktemp -d)"
  lib "write_env_file '${d}'"
  lib "write_compose_file '${d}'"
  for key in KAVENEGAR_OTP_TEMPLATE; do
    ! grep -q "^${key}=" "${d}/.env"
    ! grep -q "^      ${key}: " "${d}/docker-compose.yml"
  done
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "install --help documents the admin password option" {
  run bash -c 'cat scripts/deploy.sh | bash -s -- install --help'
  [ "$status" -eq 0 ]
  [[ "$output" == *"--admin-password"* ]]
}

@test "prompt_text secret with no terminal keeps the default and exits 0" {
  run lib 'init_prompt_io; prompt_text out "Password" mysecret secret; printf "%s" "$out"'
  [ "$status" -eq 0 ]
  [ "$output" = "mysecret" ]
}

@test "release JSON tag_name extraction matches fetch_latest_tag" {
  json='[
  {
    "url": "https://api.github.com/example",
    "tag_name": "v0.2.0-alpha.31",
    "draft": false
  }
]'
  out="$(printf '%s\n' "$json" | sed -n 's/^[[:space:]]*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  [ "$out" = "v0.2.0-alpha.31" ]
}

@test "pick_value returns the first non-empty value" {
  out="$(lib 'pick_value "" env file default')"
  [ "$out" = "env" ]
  out="$(lib 'pick_value "" "" "" fallback')"
  [ "$out" = "fallback" ]
  out="$(lib 'pick_value "" "" "" ""')"
  [ -z "$out" ]
}

@test "prompt_text with no terminal keeps the default and exits 0" {
  run lib 'init_prompt_io; prompt_text out "Question" mydefault; printf "%s" "$out"'
  [ "$status" -eq 0 ]
  [ "$output" = "mydefault" ]
}

@test "prompt_text never reads stdin even when stdin is data" {
  out="$(printf 'not-for-the-script\n' | PLUGLMS_DEPLOY_LIB_ONLY=1 bash -c "source '${SCRIPT_PATH}'; init_prompt_io; prompt_text out 'Q' def; printf '%s' \"\$out\"")"
  [ "$out" = "def" ]
}

@test "prompt_yes_no with no terminal keeps the default and exits 0" {
  run lib 'init_prompt_io; prompt_yes_no out "Proceed?" n; printf "%s" "$out"'
  [ "$status" -eq 0 ]
  [ "$output" = "n" ]
  run lib 'init_prompt_io; prompt_yes_no out "Proceed?" y; printf "%s" "$out"'
  [ "$status" -eq 0 ]
  [ "$output" = "y" ]
}

@test "prompt_text survives a failed read (closed prompt fd)" {
  run lib 'CAN_PROMPT=1; PROMPT_FD=3; exec 3<>/dev/null; prompt_text out "Q" def; printf "%s" "$out"'
  [ "$status" -eq 0 ]
  [ "$output" = "def" ]
}

@test "install --help works when piped through bash" {
  run bash -c "cat '${SCRIPT_PATH}' | bash -s -- install --help"
  [ "$status" -eq 0 ]
  [[ "$output" == *"pluglms-deploy install"* ]]
  [[ "$output" != *"Bad file descriptor"* ]]
}

@test "install without a terminal never fails on input" {
  run bash -c "'${SCRIPT_PATH}' install --help < /dev/null 2>&1"
  [ "$status" -eq 0 ]
  [[ "$output" != *"Cannot read input"* ]]
}

@test "install rejects unknown options before touching the system" {
  run bash -c "echo | bash '${SCRIPT_PATH}' install --bogus < /dev/null"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Unknown option"* ]]
}

@test "no action without a TTY prints usage and fails" {
  run bash -c "'${SCRIPT_PATH}' < /dev/null"
  [ "$status" -eq 1 ]
  [[ "$output" == *"pluglms-deploy"* ]]
}

@test "--version works when piped through bash" {
  run bash -c "echo | bash '${SCRIPT_PATH}' --version"
  [ "$status" -eq 0 ]
  [[ "$output" == *"pluglms-deploy "* ]]
}

@test "unknown action fails with usage" {
  run bash -c "echo | bash '${SCRIPT_PATH}' bogus"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Unknown action"* ]]
}

# ---- db subcommand family ------------------------------------------------

@test "db help prints the db usage and succeeds" {
  run bash -c "echo | bash '${SCRIPT_PATH}' db help < /dev/null"
  [ "$status" -eq 0 ]
  [[ "$output" == *"pluglms-deploy db <action>"* ]]
  [[ "$output" == *"restore"* ]]
  [[ "$output" == *"doctor"* ]]
}

@test "db with an unknown action fails with the db usage" {
  run bash -c "echo | bash '${SCRIPT_PATH}' db bogus < /dev/null"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Unknown db action"* ]]
  [[ "$output" == *"pluglms-deploy db <action>"* ]]
}

@test "db actions refuse to run without an installation" {
  run lib 'cmd_db list'
  [ "$status" -eq 1 ]
  [[ "$output" == *"not installed"* ]]
  run lib 'cmd_db doctor'
  [ "$status" -eq 1 ]
  [[ "$output" == *"not installed"* ]]
}

@test "db restore validates the file before touching anything" {
  d="$(mktemp -d)"
  : > "${d}/.env"; : > "${d}/compose.yml"
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; db_restore"
  [ "$status" -eq 1 ]
  [[ "$output" == *"db restore"* ]]
  printf 'not gzip' > "${d}/bad.sql.gz"
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; db_restore '${d}/bad.sql.gz'"
  [ "$status" -eq 1 ]
  [[ "$output" == *"not a valid gzip archive"* ]]
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; db_restore '${d}/missing.sql.gz'"
  [ "$status" -eq 1 ]
  [[ "$output" == *"not found"* ]]
  rm -rf "$d"
}

@test "db_restore refuses to run non-interactively without --yes" {
  d="$(mktemp -d)"
  : > "${d}/.env"; : > "${d}/compose.yml"
  printf 'x' | gzip > "${d}/ok.sql.gz"
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; db_restore '${d}/ok.sql.gz'"
  [ "$status" -eq 1 ]
  [[ "$output" == *"--yes"* ]]
  rm -rf "$d"
}

@test "db_list_backups reports an empty backup dir" {
  d="$(mktemp -d)"
  mkdir -p "${d}/backups"
  : > "${d}/.env"; : > "${d}/compose.yml"
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; BACKUP_DIR='${d}/backups'; db_list_backups"
  [ "$status" -eq 0 ]
  [[ "$output" == *"No backups"* ]]
  rm -rf "$d"
}

@test "db_list_backups lists existing backups newest first" {
  d="$(mktemp -d)"
  mkdir -p "${d}/backups"
  : > "${d}/.env"; : > "${d}/compose.yml"
  printf 'a' > "${d}/backups/pluglms-db-20260101-000000-manual.sql.gz"
  sleep 1
  printf 'b' > "${d}/backups/pluglms-db-20260102-000000-manual.sql.gz"
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; BACKUP_DIR='${d}/backups'; db_list_backups"
  [ "$status" -eq 0 ]
  [[ "$output" == *"pluglms-db-20260102-000000-manual.sql.gz"* ]]
  [[ "$output" == *"pluglms-db-20260101-000000-manual.sql.gz"* ]]
  rm -rf "$d"
}

@test "db_menu needs a terminal" {
  run lib 'db_menu'
  [ "$status" -eq 1 ]
  [[ "$output" == *"menu needs a terminal"* ]]
}

@test "the main menu offers the database entry" {
  grep -q 'Database (backup / restore / doctor)' "${SCRIPT_PATH}"
  grep -q 'db_menu ;;' "${SCRIPT_PATH}"
}

@test "the database menu offers backup, restore and doctor" {
  grep -q 'Doctor (full database check)' "${SCRIPT_PATH}"
  grep -q 'Restore from a backup' "${SCRIPT_PATH}"
  ! grep -q 'Database menu (restore, doctor, migrate)' "${SCRIPT_PATH}"
}

@test "db doctor is not confused by compose stderr noise" {
  d="$(mktemp -d)"
  mkdir -p "${d}/backups" "${d}/logs"
  : > "${d}/.env"; : > "${d}/compose.yml"
  printf 'x' > "${d}/backups/pluglms-db-20260101-000000-manual.sql.gz"
  # A compose/db_psql stub that reproduces the interpolation-warning noise:
  # compose writes warning lines to stderr on every call; psql still answers.
  stub='db_container_running() { return 0; }; compose() { printf "time=\"x\"level=warningmsg=\"noise\"\n" >&2; return 0; }; db_psql() { case "$*" in *"SELECT 1"*) printf "1\n" ;; *"server_version"*) printf "16.4\n" ;; *"pg_size_pretty"*) printf "10 MB\n" ;; *"_prisma_migrations"*) printf "0\n" ;; esac; }; curl() { return 1; }'
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; BACKUP_DIR='${d}/backups'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; db_doctor"
  [ "$status" -eq 0 ]
  [[ "$output" == *"query test (SELECT 1)"* ]]
  [[ "$output" != *"[FAIL]"* ]]
  [[ "$output" == *"database size: 10MB"* ]]
  [[ "$output" == *"PostgreSQL version: 16.4"* ]]
  rm -rf "$d"
}

@test "db doctor shows the diff when the schema drifts" {
  d="$(mktemp -d)"
  mkdir -p "${d}/backups" "${d}/logs"
  : > "${d}/.env"; : > "${d}/compose.yml"
  printf 'x' > "${d}/backups/pluglms-db-20260101-000000-manual.sql.gz"
  stub='db_container_running() { return 0; }; db_psql() { printf "1\n"; }; curl() { return 1; }; compose() { case "$*" in *"migrate diff"*) printf "ALTER TABLE fake"; return 1 ;; *"migrate status"*) printf "migrations are up to date"; return 0 ;; *) return 0 ;; esac; }'
  run lib "ENV_FILE='${d}/.env'; COMPOSE_FILE='${d}/compose.yml'; BACKUP_DIR='${d}/backups'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; db_doctor"
  [[ "$output" == *"schema drift"* ]]
  [[ "$output" == *"ALTER TABLE fake"* ]]
  rm -rf "$d"
}

@test "usage documents the db subcommand" {
  grep -q 'pluglms-deploy db <action>' "${SCRIPT_PATH}"
}

# ---- update preflight hardening -------------------------------------------

@test "preflight_disk_space refuses to continue on a nearly full disk" {
  run lib "preflight_disk_space 999999999 'pulling the new images' 2>&1"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Only"*"MB are free"* ]]
  [[ "$output" == *"docker image prune -a -f"* ]]
}

@test "preflight_disk_space passes when enough space is free" {
  run lib "preflight_disk_space 1 'a tiny operation' 2>&1"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Disk space OK"* ]]
}

@test "env_require_keys lists every missing required key and stops" {
  f="$(mktemp)"
  printf 'POSTGRES_USER=pluglms\n' > "$f"
  run lib "ENV_FILE='${f}'; env_require_keys POSTGRES_USER POSTGRES_PASSWORD JWT_ACCESS_SECRET 2>&1"
  [ "$status" -eq 1 ]
  [[ "$output" == *"POSTGRES_PASSWORD is missing"* ]]
  [[ "$output" == *"JWT_ACCESS_SECRET is missing"* ]]
  [[ "$output" != *"POSTGRES_USER is missing"* ]]
  rm -f "$f"
}

@test "env_require_keys passes when all keys are set" {
  f="$(mktemp)"
  printf 'POSTGRES_USER=pluglms\nOTP_PEPPER=abcdef0123456789\n' > "$f"
  run lib "ENV_FILE='${f}'; env_require_keys POSTGRES_USER OTP_PEPPER"
  [ "$status" -eq 0 ]
  rm -f "$f"
}

@test "container_env_restore fills only missing keys and never prints values" {
  f="$(mktemp)"
  printf 'JWT_ACCESS_SECRET=already-set\n' > "$f"
  stub='docker() { [ "$1" = inspect ] || return 1; if [ "$2" = -f ]; then printf "c0ffee\n"; else printf "JWT_ACCESS_SECRET=fromcontainer\nOTP_PEPPER=pepper-from-container\n"; fi; return 0; }; as_root() { "$@"; }'
  run lib "ENV_FILE='${f}'; ${stub}; container_env_restore pluglms-app-1 JWT_ACCESS_SECRET OTP_PEPPER"
  [ "$status" -eq 0 ]
  grep -q '^JWT_ACCESS_SECRET=already-set$' "$f"
  grep -q '^OTP_PEPPER=pepper-from-container$' "$f"
  [[ "$output" != *"pepper-from-container"* ]]
  [[ "$output" == *"Restored OTP_PEPPER"* ]]
  rm -f "$f"
}

@test "container_env_restore is a no-op when the container does not exist" {
  f="$(mktemp)"
  stub='docker() { return 1; }; as_root() { "$@"; }'
  run lib "ENV_FILE='${f}'; ${stub}; container_env_restore pluglms-app-1 OTP_PEPPER"
  [ "$status" -eq 0 ]
  [ ! -s "$f" ]
  rm -f "$f"
}

@test "the heal pass defaults POSTGRES_USER and POSTGRES_DB but never invents POSTGRES_PASSWORD" {
  d="$(mktemp -d)"
  printf 'POSTGRES_USER=\nPOSTGRES_DB=\nAPP_PORT=8080\n' > "${d}/.env"
  run lib "write_env_file '${d}'"
  [ "$status" -eq 0 ]
  grep -q '^POSTGRES_USER=pluglms$' "${d}/.env"
  grep -q '^POSTGRES_DB=pluglms$' "${d}/.env"
  ! grep -q '^POSTGRES_PASSWORD=' "${d}/.env"
  rm -rf "$d"
}

# ---- install: database password sync stage ---------------------------------

# db_sync_password sends ALTER USER over stdin inside the db container; the
# password must never appear on a command line or in any output.
@test "db_sync_password pipes ALTER USER on stdin and never in argv" {
  f="$(mktemp)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_DB=pluglms\nPOSTGRES_PASSWORD=hunter2\n' > "$f"
  stub='compose() { printf "%s\n" "$*" > "${CAPTURE}"; cat > "${CAPTURE}.stdin"; }'
  run lib "ENV_FILE='${f}'; CAPTURE='${f}.argv'; ${stub}; db_sync_password"
  [ "$status" -eq 0 ]
  grep -q -- '-f -$' "${f}.argv"
  grep -q 'ON_ERROR_STOP=1' "${f}.argv"
  grep -q -- '-U pluglms' "${f}.argv"
  grep -q -- '-d pluglms' "${f}.argv"
  ! grep -q 'hunter2' "${f}.argv"
  grep -qF 'ALTER USER "pluglms" WITH PASSWORD '\''hunter2'\'';' "${f}.argv.stdin"
  [[ "$output" != *"hunter2"* ]]
  rm -f "$f" "${f}.argv" "${f}.argv.stdin"
}

@test "db_sync_password fails fast when POSTGRES_PASSWORD is empty" {
  f="$(mktemp)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_DB=pluglms\nPOSTGRES_PASSWORD=\n' > "$f"
  stub='compose() { echo "COMPOSE-WAS-CALLED" >&2; }'
  run lib "ENV_FILE='${f}'; ${stub}; db_sync_password"
  [ "$status" -eq 1 ]
  [[ "$output" != *"COMPOSE-WAS-CALLED"* ]]
  rm -f "$f"
}

@test "install stage: a lost POSTGRES_PASSWORD is generated and registered, db untouched without a volume" {
  d="$(mktemp -d)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_PASSWORD=\n' > "${d}/.env"
  stub='as_root() { "$@"; }; docker() { [ "$1" = volume ] && return 0; return 1; }; compose() { echo "COMPOSE-CALLED" >&2; return 1; }'
  run lib "ENV_FILE='${d}/.env'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; install_db_password_stage"
  [ "$status" -eq 0 ]
  pw="$(grep '^POSTGRES_PASSWORD=' "${d}/.env" | cut -d= -f2-)"
  [ "${#pw}" -eq 48 ]
  [[ "$pw" =~ ^[0-9a-f]+$ ]]
  [[ "$output" != *"${pw}"* ]]
  [[ "$output" != *"COMPOSE-CALLED"* ]]
  rm -rf "$d"
}

@test "install stage: existing volume starts the db alone and keeps a working password" {
  d="$(mktemp -d)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_DB=pluglms\nPOSTGRES_PASSWORD=keepme\n' > "${d}/.env"
  stub='as_root() { "$@"; }; docker() { [ "$1" = volume ] && echo pluglms_db-data; }; compose() { printf "%s\n" "$*" >> "$CAPTURE"; return 0; }; db_sync_password() { printf "SYNC\n" >> "$CAPTURE"; }'
  run lib "ENV_FILE='${d}/.env'; CAPTURE='${d}/calls'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; install_db_password_stage"
  [ "$status" -eq 0 ]
  grep -q '^up -d db$' "${d}/calls"
  ! grep -q '^SYNC$' "${d}/calls"
  grep -q '^POSTGRES_PASSWORD=keepme$' "${d}/.env"
  rm -rf "$d"
}

@test "install stage: empty password with an existing volume is generated and synced" {
  d="$(mktemp -d)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_DB=pluglms\nPOSTGRES_PASSWORD=\n' > "${d}/.env"
  stub='as_root() { "$@"; }; docker() { [ "$1" = volume ] && echo pluglms_db-data; }; compose() { printf "%s\n" "$*" >> "$CAPTURE"; cat > "${CAPTURE}.stdin"; return 0; }; sleep() { :; }'
  run lib "ENV_FILE='${d}/.env'; CAPTURE='${d}/calls'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; install_db_password_stage"
  [ "$status" -eq 0 ]
  pw="$(grep '^POSTGRES_PASSWORD=' "${d}/.env" | cut -d= -f2-)"
  [ "${#pw}" -eq 48 ]
  grep -q '^up -d db$' "${d}/calls"
  grep -qF "ALTER USER \"pluglms\" WITH PASSWORD '${pw}';" "${d}/calls.stdin"
  rm -rf "$d"
}

@test "install stage: a database that never becomes ready fails the install" {
  d="$(mktemp -d)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_PASSWORD=pw\n' > "${d}/.env"
  stub='as_root() { "$@"; }; docker() { [ "$1" = volume ] && echo pluglms_db-data; }; compose() { case "$*" in *"up -d db"*) return 0 ;; *) return 1 ;; esac; }; sleep() { :; }'
  run lib "ENV_FILE='${d}/.env'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; install_db_password_stage"
  [ "$status" -eq 1 ]
  [[ "$output" == *"did not become ready"* ]]
  rm -rf "$d"
}

@test "install stage: a failed password alignment fails the install without leaking the value" {
  d="$(mktemp -d)"
  printf 'POSTGRES_USER=pluglms\nPOSTGRES_DB=pluglms\nPOSTGRES_PASSWORD=\n' > "${d}/.env"
  stub='as_root() { "$@"; }; docker() { [ "$1" = volume ] && echo pluglms_db-data; }; compose() { case "$*" in *"pg_isready"*|*"up -d db"*) return 0 ;; *) return 1 ;; esac; }; sleep() { :; }'
  run lib "ENV_FILE='${d}/.env'; LOG_DIR='${d}/logs'; LOG_FILE='${d}/logs/deploy.log'; ${stub}; install_db_password_stage"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Could not align the database password"* ]]
  pw="$(grep '^POSTGRES_PASSWORD=' "${d}/.env" | cut -d= -f2-)"
  [ "${#pw}" -eq 48 ]
  [[ "$output" != *"${pw}"* ]]
  rm -rf "$d"
}

@test "cmd_install wires the database password stage before the stack starts" {
  grep -q 'install_db_password_stage || return 1' "${SCRIPT_PATH}"
  body="$(awk '/^cmd_install\(\) \{/{f=1; next} f && /^\}/{exit} f' "${SCRIPT_PATH}")"
  ! grep -q 'db_volume' <<<"$body"
}

# ---- uninstall ------------------------------------------------------------

@test "uninstall --help prints the usage and succeeds" {
  run bash -c "echo | bash '${SCRIPT_PATH}' uninstall --help < /dev/null 2>&1"
  [ "$status" -eq 0 ]
  [[ "$output" == *"pluglms-deploy uninstall"* ]]
  [[ "$output" == *"--purge-backups"* ]]
}

@test "uninstall rejects unknown options" {
  run bash -c "echo | bash '${SCRIPT_PATH}' uninstall --bogus < /dev/null 2>&1"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Unknown option"* ]]
}

@test "remove stays a working alias of uninstall" {
  run bash -c "echo | bash '${SCRIPT_PATH}' remove --bogus < /dev/null 2>&1"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Unknown option"* ]]
}

@test "usage and menu document the uninstall command" {
  grep -q 'pluglms-deploy uninstall' "${SCRIPT_PATH}"
  grep -q 'Remove PlugLMS (uninstall)' "${SCRIPT_PATH}"
}

# ---- registry mirrors ------------------------------------------------------

@test "default mirror candidates include the Iranian mirrors" {
  out="$(lib 'printf "%s" "$DEFAULT_MIRROR_CANDIDATES"')"
  [[ "$out" == *docker.arvancloud.ir* ]]
  [[ "$out" == *docker.mirrors.liara.ir* ]]
}

@test "mirror_list_to_json builds a JSON array" {
  out="$(lib 'mirror_list_to_json https://a.example/ https://b.example')"
  [ "$out" = '["https://a.example", "https://b.example"]' ]
  out="$(lib 'mirror_list_to_json')"
  [ "$out" = '[]' ]
}

@test "daemon_json_set_mirrors merges, keeps other keys and removes on '-'" {
  f="$(mktemp)"
  printf '{"max-concurrent-downloads": 3}\n' > "$f"
  run lib "daemon_json_set_mirrors '$f' '[\"https://m.example\"]'"
  [ "$status" -eq 0 ]
  grep -q '"registry-mirrors": \[' "$f"
  grep -q 'max-concurrent-downloads' "$f"
  run lib "daemon_json_set_mirrors '$f' -"
  [ "$status" -eq 0 ]
  ! grep -q 'registry-mirrors' "$f"
  grep -q 'max-concurrent-downloads' "$f"
  rm -f "$f"
}

@test "daemon_json_set_mirrors creates a file when daemon.json is missing" {
  f="$(mktemp -u)"
  run lib "daemon_json_set_mirrors '$f' '[\"https://m.example\"]'"
  [ "$status" -eq 0 ]
  grep -q 'https://m.example' "$f"
  rm -f "$f"
}

@test "daemon_json_set_mirrors refuses a non-object daemon.json" {
  f="$(mktemp)"
  printf '[1, 2]\n' > "$f"
  run lib "daemon_json_set_mirrors '$f' '[\"https://m.example\"]'"
  [ "$status" -ne 0 ]
  rm -f "$f"
}

@test "set_ghcr_registry rewrites and resets the stack images" {
  d="$(mktemp -d)"
  printf 'APP_IMAGE=ghcr.io/masolutionexpert/pluglms\nTOOLS_IMAGE=ghcr.io/masolutionexpert/pluglms-tools\nDB_IMAGE=ghcr.io/masolutionexpert/pluglms-postgres:16-alpine\n' > "$d/.env"
  run lib "set_ghcr_registry '$d/.env' ghcr.io"
  [ "$status" -eq 0 ]
  grep -q '^APP_IMAGE=ghcr.io/masolutionexpert/pluglms$' "$d/.env"
  grep -q '^DB_IMAGE=ghcr.io/masolutionexpert/pluglms-postgres:16-alpine$' "$d/.env"
  rm -rf "$d"
}

@test "usage, menu and dispatch document the mirrors command" {
  grep -q 'pluglms-deploy mirrors' "${SCRIPT_PATH}"
  grep -q 'Registry mirrors (change mirrors)' "${SCRIPT_PATH}"
  grep -q 'mirrors|change-mirrors)' "${SCRIPT_PATH}"
}

@test "mirrors help prints the usage" {
  run bash -c "bash '${SCRIPT_PATH}' mirrors --help < /dev/null 2>&1"
  [ "$status" -eq 0 ]
  [[ "$output" == *'pluglms-deploy mirrors'* ]]
  [[ "$output" == *'--ghcr REGISTRY'* ]]
}

@test "mirrors rejects unknown actions and options" {
  run bash -c "bash '${SCRIPT_PATH}' mirrors bogus < /dev/null 2>&1"
  [ "$status" -eq 1 ]
  run bash -c "bash '${SCRIPT_PATH}' mirrors on --bogus < /dev/null 2>&1"
  [ "$status" -ne 0 ]
  [[ "$output" == *'Unknown option'* ]]
}
