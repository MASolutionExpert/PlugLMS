#!/usr/bin/env bash
# Test harness of deploy/install.sh — mock Docker, curl and apt.
#
# The installer is sourced inside a sandbox: no Docker daemon, no network and
# no root are needed. Every case runs the real installer code against the
# mocks in deploy/tests/mockbin.
set -uo pipefail

HARNESS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${HARNESS_DIR}/../.." && pwd)"
MOCKBIN="${HARNESS_DIR}/mockbin"

PASS=0
FAIL=0
CURRENT_CASE=""

pass() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
fail() {
  FAIL=$((FAIL + 1))
  printf '  FAIL %s\n' "$1"
  if [[ -n "${2:-}" ]]; then printf '       %s\n' "$2"; fi
}

check() { # check <description> <actual> <expected>
  if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "expected [$3], got [$2]"; fi
}

check_contains() { # check_contains <description> <haystack> <needle>
  if [[ "$2" == *"$3"* ]]; then pass "$1"; else fail "$1" "missing [$3]"; fi
}

check_not_contains() {
  if [[ "$2" != *"$3"* ]]; then pass "$1"; else fail "$1" "unexpected [$3]"; fi
}

new_sandbox() { # new_sandbox <name> -> sets SANDBOX
  SANDBOX="$(mktemp -d "${TMPDIR:-/tmp}/pluglms-installer-${1:-case}.XXXXXX")"
  export SANDBOX
  mkdir -p "${SANDBOX}/deploy/tests" "${SANDBOX}/prisma" "${SANDBOX}/state" "${SANDBOX}/bin" "${SANDBOX}/tmp"
  cp "${REPO_ROOT}/deploy/install.sh" "${SANDBOX}/deploy/install.sh"
  cp "${REPO_ROOT}/deploy/compose.yml" "${SANDBOX}/deploy/compose.yml"
  cp "${REPO_ROOT}/deploy/tests/encrypt-password.js" "${SANDBOX}/deploy/tests/encrypt-password.js"
  cp "${REPO_ROOT}/prisma/admin-credentials.js" "${SANDBOX}/prisma/admin-credentials.js"
  export PLUGLMS_HOME="${SANDBOX}/state"
  export MOCK_REPO_ROOT="${SANDBOX}"
  export MOCK_LOG="${SANDBOX}/mock.log"
  export PATH="${MOCKBIN}:${PATH}"
  export PLUGLMS_HEALTH_ATTEMPTS=2
  export PLUGLMS_HEALTH_INTERVAL=0
  export PLUGLMS_DB_WAIT_ATTEMPTS=2
  export PLUGLMS_DB_WAIT_INTERVAL=0
  export PLUGLMS_APT_KEYRING_DIR="${SANDBOX}/apt/keyrings"
  export PLUGLMS_APT_SOURCES_DIR="${SANDBOX}/apt/sources.list.d"
  export PLUGLMS_ASSUME_YES=1
  export MOCK_HEALTH_OK=1
  : > "${MOCK_LOG}"
}

# run_case <name> <script> -> sets CASE_OUT, CASE_RC
run_case() {
  CURRENT_CASE="$1"
  local script="$2"
  local file="${SANDBOX}/case.sh"
  printf '%s\n' "${script}" > "${file}"
  CASE_OUT="$(bash "${file}" 2>&1)"
  CASE_RC=$?
  printf '\n--- case: %s (rc=%s) ---\n%s\n' "${CURRENT_CASE}" "${CASE_RC}" "${CASE_OUT}"
}

# ── case 1: a fresh environment ────────────────────────────────────────────
new_sandbox fresh
run_case "fresh environment" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
write_fresh_env "0.2.0-alpha.20"
ensure_database_url
printf "MODE=%s\n" "$(stat -c "%a" "${ENV_FILE}")"
printf "TAG=%s\n" "$(env_get IMAGE_TAG)"
printf "DBHOST=%s\n" "$(env_get DATABASE_URL | sed -E "s#postgresql://[^@]*@([^/]*)/.*#\1#")"
printf "DBNAME=%s\n" "$(env_get DATABASE_URL | sed -E "s#.*/([^?]*).*#\1#")"
printf "PLAINTEXT=%s\n" "$(grep -c "^SUPER_ADMIN_PASSWORD=" "${ENV_FILE}" || true)"
printf "HASKEY=%s\n" "$(grep -c "^SETTINGS_ENCRYPTION_KEY=" "${ENV_FILE}" || true)"
printf "HASOTP=%s\n" "$(grep -c "^OTP_PEPPER=" "${ENV_FILE}" || true)"
printf "HASJWT=%s\n" "$(grep -c "^JWT_ACCESS_SECRET=" "${ENV_FILE}" || true)"
'
check "the .env file is private" "$(printf '%s' "$CASE_OUT" | sed -n 's/^MODE=//p')" "600"
check "the release tag is stored" "$(printf '%s' "$CASE_OUT" | sed -n 's/^TAG=//p')" "0.2.0-alpha.20"
check "the database host is the db service" "$(printf '%s' "$CASE_OUT" | sed -n 's/^DBHOST=//p')" "db:5432"
check "the database name is pluglms" "$(printf '%s' "$CASE_OUT" | sed -n 's/^DBNAME=//p')" "pluglms"
check "no plain admin password is stored" "$(printf '%s' "$CASE_OUT" | sed -n 's/^PLAINTEXT=//p')" "0"
check "the settings key is stored" "$(printf '%s' "$CASE_OUT" | sed -n 's/^HASKEY=//p')" "1"
check "the OTP pepper is stored" "$(printf '%s' "$CASE_OUT" | sed -n 's/^HASOTP=//p')" "1"
check "the JWT secret is stored" "$(printf '%s' "$CASE_OUT" | sed -n 's/^HASJWT=//p')" "1"

# ── case 2: a password with special characters ──────────────────────────────
new_sandbox encoding
run_case "database url encoding" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
write_fresh_env "0.2.0-alpha.20"
env_set POSTGRES_PASSWORD "p@ss w/rd:#"
ensure_database_url
printf "URL=%s\n" "$(env_get DATABASE_URL)"
'
check_contains "the password is percent encoded" "$CASE_OUT" "p%40ss%20w%2Frd%3A%23"

# ── case 3: backup, manifest and restore ────────────────────────────────────
new_sandbox backup
run_case "backup and restore" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
write_fresh_env "0.2.0-alpha.20"
ensure_database_url
new_backup "test"
file="${BACKUP_FILE}"
printf "FILE=%s\n" "${file}"
printf "GZ=%s\n" "$(gzip -t "${file}" 2>/dev/null && echo yes || echo no)"
printf "CONTENT=%s\n" "$(gzip -dc "${file}" | grep -c "CREATE TABLE" || true)"
write_rollback_manifest "0.2.0-alpha.19" "0.2.0-alpha.20" "${file}"
printf "MANIFEST=%s\n" "$(cat "${BACKUP_DIR}/rollback-0.2.0-alpha.20.manifest")"
export MOCK_CAPTURE_STDIN="${SANDBOX}/restored.sql"
db_restore "${file}"
printf "RESTORED=%s\n" "$(grep -c "CREATE TABLE" "${SANDBOX}/restored.sql" || true)"
'
check_contains "the backup is a gzip archive" "$CASE_OUT" "GZ=yes"
check_contains "the backup holds the dump" "$CASE_OUT" "CONTENT=1"
check_contains "the manifest records the versions" "$CASE_OUT" "from_tag=0.2.0-alpha.19"
check_contains "the manifest records the target" "$CASE_OUT" "to_tag=0.2.0-alpha.20"
check_contains "the backup is restored decompressed" "$CASE_OUT" "RESTORED=1"

# ── case 4: the PostgreSQL image falls back to the public image ─────────────
new_sandbox image-fallback
run_case "postgres image fallback" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
write_fresh_env "0.2.0-alpha.20"
env_set POSTGRES_IMAGE "ghcr.io/masolutionexpert/pluglms-postgres:16-alpine"
export MOCK_PULL_FAIL_MATCH="pluglms-postgres"
pull_image "$(env_get POSTGRES_IMAGE)" || printf "PULL_FAILED=1\n"
printf "IMAGE=%s\n" "$(env_get POSTGRES_IMAGE)"
'
check_not_contains "the mirror failure is handled" "$CASE_OUT" "PULL_FAILED=1"
check_contains "the public image is used" "$CASE_OUT" "IMAGE=postgres:16-alpine"

# ── case 5: the latest release tag ──────────────────────────────────────────
new_sandbox release
cat > "${SANDBOX}/releases.json" <<'JSON'
[{"tag_name":"v0.2.0-alpha.20","prerelease":true},{"tag_name":"v0.2.0-alpha.19","prerelease":true}]
JSON
export MOCK_RELEASES_FILE="${SANDBOX}/releases.json"
run_case "latest release tag" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
printf "TAG=%s\n" "$(latest_release_tag)"
'
check_contains "the newest tag is found" "$CASE_OUT" "TAG=0.2.0-alpha.20"

# ── case 6: the release file falls back to the local copy ───────────────────
new_sandbox fetch
run_case "release file fallback" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
export MOCK_CURL_FAIL_MATCH="github"
dest="${SANDBOX}/compose.yml"
if fetch_release_file "deploy/compose.yml" "${dest}" "0.2.0-alpha.20"; then
  printf "FETCHED=1\n"
fi
printf "LOCAL=%s\n" "$(grep -c "services:" "${dest}" || true)"
'
check_contains "the local copy replaces the download" "$CASE_OUT" "FETCHED=1"
check_contains "the local copy is used" "$CASE_OUT" "LOCAL=1"

# ── case 7: the installation ────────────────────────────────────────────────
new_sandbox install
run_case "installation" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
TARGET_TAG="0.2.0-alpha.20"
cmd_install >/dev/null 2>&1
printf "RC=%s\n" "$?"
printf "ENV=%s\n" "$(test -f "${ENV_FILE}" && echo yes || echo no)"
printf "MODE=%s\n" "$(stat -c "%a" "${ENV_FILE}")"
printf "COMPOSE=%s\n" "$(test -f "${STATE_DIR}/compose.yml" && echo yes || echo no)"
printf "INSTALLER=%s\n" "$(test -f "${STATE_DIR}/install.sh" && echo yes || echo no)"
printf "TAG=%s\n" "$(env_get IMAGE_TAG)"
printf "ENCRYPTED=%s\n" "$(test -n "$(env_get SUPER_ADMIN_PASSWORD_ENCRYPTED)" && echo yes || echo no)"
printf "PLAINTEXT=%s\n" "$(grep -c "^SUPER_ADMIN_PASSWORD=" "${ENV_FILE}" || true)"
printf "MIGRATE=%s\n" "$(grep -c "compose-run service=migrate" "${MOCK_LOG}" || true)"
printf "PULLS=%s\n" "$(grep -c "^docker pull " "${MOCK_LOG}" || true)"
printf "DBUP=%s\n" "$(grep -c "compose-exec service=db cmd=pg_isready" "${MOCK_LOG}" || true)"
'
check_contains "the installation succeeds" "$CASE_OUT" "RC=0"
check_contains "the environment file exists" "$CASE_OUT" "ENV=yes"
check_contains "the environment file is private" "$CASE_OUT" "MODE=600"
check_contains "the compose file is stored" "$CASE_OUT" "COMPOSE=yes"
check_contains "the installer is stored" "$CASE_OUT" "INSTALLER=yes"
check_contains "the release tag is stored" "$CASE_OUT" "TAG=0.2.0-alpha.20"
check_contains "the admin password is encrypted" "$CASE_OUT" "ENCRYPTED=yes"
check_not_contains "no plain admin password is stored" "$CASE_OUT" "PLAINTEXT=1"
check_contains "the migration service runs" "$CASE_OUT" "MIGRATE=1"
check_contains "the images are pulled" "$CASE_OUT" "PULLS=3"
check_contains "the database is probed" "$CASE_OUT" "DBUP=1"

# ── case 8: the update keeps a backup and writes a manifest ─────────────────
new_sandbox update
run_case "update" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
write_fresh_env "0.2.0-alpha.19"
ensure_database_url
printf "OLD=%s\n" "$(env_get IMAGE_TAG)"
TARGET_TAG="0.2.0-alpha.20"
cmd_update >/dev/null 2>&1
printf "RC=%s\n" "$?"
printf "TAG=%s\n" "$(env_get IMAGE_TAG)"
printf "BACKUPS=%s\n" "$(ls -1 "${BACKUP_DIR}"/*.gz 2>/dev/null | wc -l)"
printf "MANIFEST=%s\n" "$(cat "${BACKUP_DIR}/rollback-0.2.0-alpha.20.manifest" 2>/dev/null | grep -c from_tag || true)"
'
check_contains "the update succeeds" "$CASE_OUT" "RC=0"
check_contains "the new tag is stored" "$CASE_OUT" "TAG=0.2.0-alpha.20"
check_contains "a backup is kept" "$CASE_OUT" "BACKUPS=1"
check_contains "a rollback manifest is written" "$CASE_OUT" "MANIFEST=1"

# ── case 9: a failed update restores the previous release ───────────────────
new_sandbox rollback
run_case "failed update rolls back" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
unset MOCK_HEALTH_OK
write_fresh_env "0.2.0-alpha.19"
ensure_database_url
TARGET_TAG="0.2.0-alpha.20"
( cmd_update >/dev/null 2>&1 )
printf "RC=%s\n" "$?"
printf "TAG=%s\n" "$(env_get IMAGE_TAG)"
'
check_contains "the update fails" "$CASE_OUT" "RC=1"
check_contains "the previous release is restored" "$CASE_OUT" "TAG=0.2.0-alpha.19"

# ── case 10: a legacy .env is migrated ──────────────────────────────────────
new_sandbox legacy
cat > "${SANDBOX}/.env" <<'ENV'
DATABASE_URL=postgresql://legacy:legacy@127.0.0.1:5432/pluglms?schema=public
SETTINGS_ENCRYPTION_KEY=legacy-settings-key
OTP_PEPPER=legacy-otp-pepper
JWT_ACCESS_SECRET=legacy-access
JWT_REFRESH_SECRET=legacy-refresh
APP_ORIGIN=http://127.0.0.1:8080
ENV
run_case "legacy environment" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
TARGET_TAG="0.2.0-alpha.20"
cmd_install >/dev/null 2>&1
printf "RC=%s\n" "$?"
printf "KEY=%s\n" "$(env_get SETTINGS_ENCRYPTION_KEY)"
printf "LEGACY=%s\n" "$(env_get LEGACY_DATABASE_URL)"
printf "HOST=%s\n" "$(env_get DATABASE_URL | sed -E "s#postgresql://[^@]*@([^/]*)/.*#\1#")"
printf "OLD=%s\n" "$(test -f "${STATE_DIR}/.env.old" && echo yes || echo no)"
'
check_contains "the installation succeeds" "$CASE_OUT" "RC=0"
check_contains "the existing secrets are kept" "$CASE_OUT" "KEY=legacy-settings-key"
check_contains "the old database URL is kept" "$CASE_OUT" "LEGACY=postgresql://legacy:legacy@127.0.0.1:5432/pluglms"
check_contains "the database points to the db service" "$CASE_OUT" "HOST=db:5432"
check_contains "the legacy file is copied" "$CASE_OUT" "OLD=yes"

# ── case 11: the Docker repository mirror ───────────────────────────────────
new_sandbox apt
run_case "docker repository mirror" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
install_docker_apt >/dev/null 2>&1
printf "RC=%s\n" "$?"
printf "APT=%s\n" "$(grep -c "apt-get update" "${MOCK_LOG}" || true)"
'
check_contains "the mirror installation fails without a reachable mirror" "$CASE_OUT" "RC=1"
check_not_contains "no apt update runs without a reachable mirror" "$CASE_OUT" "APT=1"

new_sandbox apt-ok
export MOCK_DOCKER_MIRROR_OK=1
run_case "docker repository mirror available" '
source "${SANDBOX}/deploy/install.sh"
trap - ERR
set +e
install_docker_apt >/dev/null 2>&1
printf "RC=%s\n" "$?"
printf "LIST=%s\n" "$(test -f "${PLUGLMS_APT_SOURCES_DIR}/docker.list" && echo yes || echo no)"
printf "APT=%s\n" "$(grep -c "Dir::Etc::sourcelist=" "${MOCK_LOG}" || true)"
printf "TIMEOUT=%s\n" "$(grep -q "Acquire::http::Timeout=15" "${MOCK_LOG}" && echo yes || echo no)"
'
check_contains "the mirror installation succeeds" "$CASE_OUT" "RC=0"
check_contains "the Docker list is written" "$CASE_OUT" "LIST=yes"
check_contains "the apt update is limited to the Docker list" "$CASE_OUT" "APT=1"
check_contains "the apt update has a timeout" "$CASE_OUT" "TIMEOUT=yes"

printf '\n%s passed, %s failed\n' "${PASS}" "${FAIL}"
[[ "${FAIL}" -eq 0 ]]
