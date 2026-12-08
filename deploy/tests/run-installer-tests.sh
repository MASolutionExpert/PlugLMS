#!/usr/bin/env bash
# Installer test harness — mock Docker, curl and PostgreSQL commands.
#
# The cloud workspace has no Docker daemon and no PostgreSQL server, so the
# installer paths that talk to them are exercised here with mock commands on
# PATH. The scenarios are:
#
#   1. the release tag derivation (with jq and with the fallback parser)
#   2. the PostgreSQL backup abort (a failing backup must stop the change)
#   3. DATABASE_URL_CONTAINER for a local and for an external database
#   4. the tools image pull (and the abort when the tools image is missing)
#   5. the super-admin password rotation
#   6. the SMS provider configuration (the console driver needs an explicit opt-in)
#   7. the mandatory backup, the rollback manifest and the schema-aware rollback
#
# Usage: bash deploy/tests/run-installer-tests.sh
set -uo pipefail

# ---------------------------------------------------------------------------
# hermetic environment
# ---------------------------------------------------------------------------

# Every scenario is driven by the .env of its sandbox. An ambient environment
# (a CI job, a shell profile) must not leak into it: the installer reads its
# settings from .env, and Docker Compose resolves ${VAR} from the shell
# environment before the .env file. A stray SETTINGS_ENCRYPTION_KEY would
# therefore encrypt the rotated password with a different key than the one the
# sandbox uses, and the scenario would fail for the wrong reason.
unset DATABASE_URL DATABASE_URL_CONTAINER POSTGRES_USER POSTGRES_PASSWORD \
  POSTGRES_DB APP_PORT APP_ORIGIN JWT_ACCESS_SECRET JWT_REFRESH_SECRET \
  SETTINGS_ENCRYPTION_KEY OTP_PEPPER GHCR_OWNER IMAGE_TAG \
  SUPER_ADMIN_USERNAME SUPER_ADMIN_PASSWORD SUPER_ADMIN_PASSWORD_ENCRYPTED \
  NEW_SUPER_ADMIN_PASSWORD SMS_PROVIDER ALLOW_CONSOLE_SMS

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${TESTS_DIR}/../.." && pwd)"
MOCK_BIN="${TESTS_DIR}/mockbin"
BASH_BIN="$(command -v bash)"

PASSED=0
FAILED=0

pass() { PASSED=$((PASSED + 1)); printf '  ok   %s\n' "$1"; }
fail() {
  FAILED=$((FAILED + 1))
  printf '  FAIL %s\n' "$1"
  if [[ $# -gt 1 ]]; then
    printf '       %s\n' "$2"
  fi
}
check() {
  if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "expected '${3}', got '${2}'"; fi
}
check_zero() {
  if [[ "$2" == "0" ]]; then pass "$1"; else fail "$1" "expected exit code 0, got '${2}'"; fi
}
check_nonzero() {
  if [[ "$2" != "0" ]]; then pass "$1"; else fail "$1" "expected a non-zero exit code"; fi
}
check_contains() {
  if [[ "$2" == *"$3"* ]]; then pass "$1"; else fail "$1" "'${3}' is missing"; fi
}
check_not_contains() {
  if [[ "$2" != *"$3"* ]]; then pass "$1"; else fail "$1" "'${3}' must not appear"; fi
}

# ---------------------------------------------------------------------------
# sandbox
# ---------------------------------------------------------------------------

# Creates an isolated sandbox: the installer is copied into it, so its root
# directory (and therefore the .env and the backups) is the sandbox itself.
new_sandbox() {
  SANDBOX="$(mktemp -d "${TMPDIR:-/tmp}/pluglms-installer-XXXXXX")"
  mkdir -p "${SANDBOX}/deploy"
  cp "${REPO_ROOT}/deploy/install.sh" "${SANDBOX}/deploy/install.sh"

  MOCK_LOG="${SANDBOX}/mock.log"
  : > "${MOCK_LOG}"

  export MOCK_LOG
  export MOCK_REPO_ROOT="${REPO_ROOT}"
  export INSTALLER_PATH="${SANDBOX}/deploy/install.sh"
  export PATH="${MOCK_BIN}:${PATH}"
  export MOCK_GATEWAY_IP="172.17.0.1"
  export MOCK_BRIDGE_SUBNET="172.17.0.0/16"
  export MOCK_PSQL_HBA="${SANDBOX}/pg_hba.conf"
  export MOCK_PSQL_CONF="${SANDBOX}/postgresql.conf"
  export MOCK_LISTEN_ADDRESSES="localhost"
  unset MOCK_CURL_FILE MOCK_CURL_EXIT MOCK_PULL_FAIL_MATCH MOCK_PG_DUMP_FAIL
  unset MOCK_IMAGE_MIGRATIONS MOCK_IMAGE_MIGRATIONS_FAIL MOCK_APPLIED_MIGRATIONS
  unset MOCK_MIGRATIONS_TABLE MOCK_PSQL_FAIL_MATCH MOCK_TARGET_TAG

  printf 'local all all trust\n' > "${MOCK_PSQL_HBA}"
  printf '# PostgreSQL configuration\nport = 5432\n' > "${MOCK_PSQL_CONF}"

  cat > "${SANDBOX}/.env" <<'ENV'
DATABASE_URL=postgresql://pluglms:s3cret-pass@127.0.0.1:5432/pluglms?schema=public
POSTGRES_USER=pluglms
POSTGRES_PASSWORD=s3cret-pass
POSTGRES_DB=pluglms
APP_PORT=8080
APP_ORIGIN=http://localhost:8080
JWT_ACCESS_SECRET=1f0a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8
JWT_REFRESH_SECRET=9a8b7c6d5e4f302122334455667788990011223344556677889900112233445566
SETTINGS_ENCRYPTION_KEY=2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809
OTP_PEPPER=8f4c2a1b9e7d6c5a4b3f2e1d0c9b8a7f
GHCR_OWNER=masolutionexpert
IMAGE_TAG=0.2.0-alpha.19
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PASSWORD=old-plain-password
ENV
}

# Runs a case script in the sandbox. The installer is sourced, not executed,
# so a single function can be exercised in isolation.
run_case() {
  printf '%s\n' "$1" > "${SANDBOX}/case.sh"
  CASE_OUTPUT="$(bash "${SANDBOX}/case.sh" 2>&1)"
  CASE_RC=$?
  return 0
}

case_value() {
  printf '%s' "${CASE_OUTPUT}" | sed -n "s/^$1=//p" | head -n 1
}

# A PATH without jq, to exercise the fallback parser of derive_release_tag.
build_minimal_path() {
  MINIMAL_BIN="${SANDBOX}/minimal-bin"
  mkdir -p "${MINIMAL_BIN}"
  local tool resolved
  for tool in awk basename cat chmod cp cut date dirname grep head mkdir mktemp \
               mv rm sed sleep tail tr uname wc; do
    resolved="$(command -v "${tool}" 2>/dev/null || true)"
    [[ -n "${resolved}" ]] && ln -sf "${resolved}" "${MINIMAL_BIN}/${tool}"
  done
}

# ---------------------------------------------------------------------------
# 1. release tag derivation
# ---------------------------------------------------------------------------

CASE_TAG="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
if tag="$(derive_release_tag)"; then rc=0; else rc=$?; fi
printf 'TAG=%s\n' "${tag}"
printf 'RC=%s\n' "${rc}"
EOS
)"

scenario_tag_derivation() {
  printf 'release tag derivation\n'
  new_sandbox
  cat > "${SANDBOX}/releases.json" <<'JSON'
[
  { "tag_name": "v0.2.0-alpha.99", "draft": true },
  { "tag_name": "v0.2.0-alpha.18", "draft": false }
]
JSON
  export MOCK_CURL_FILE="${SANDBOX}/releases.json"

  run_case "${CASE_TAG}"
  check "the published release is used and the draft is skipped" "$(case_value TAG)" "0.2.0-alpha.18"

  build_minimal_path
  CASE_OUTPUT="$(PATH="${MOCK_BIN}:${MINIMAL_BIN}" "${BASH_BIN}" "${SANDBOX}/case.sh" 2>&1)"
  check "the fallback parser (no jq) returns the same tag" "$(case_value TAG)" "0.2.0-alpha.18"

  # GitHub cannot be reached: the installer has to fall back to DEFAULT_TAG.
  unset MOCK_CURL_FILE
  run_case "${CASE_TAG}"
  check_nonzero "an unreachable GitHub fails the derivation" "$(case_value RC)"
  check "no tag is invented when GitHub is unreachable" "$(case_value TAG)" ""
}

# ---------------------------------------------------------------------------
# 2. the PostgreSQL backup abort
# ---------------------------------------------------------------------------

CASE_BACKUP_ABORT="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
# The backup directory cannot be created: the backup has to abort the change.
: > "${SANDBOX}/blocked"
BACKUP_DIR="${SANDBOX}/blocked/backups"
rc_listen=0
ensure_postgres_listen_addresses || rc_listen=$?
rc_hba=0
ensure_pg_hba_rule || rc_hba=$?
printf 'LISTEN_RC=%s\n' "${rc_listen}"
printf 'HBA_RC=%s\n' "${rc_hba}"
EOS
)"

CASE_BACKUP_OK="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc_listen=0
ensure_postgres_listen_addresses || rc_listen=$?
rc_hba=0
ensure_pg_hba_rule || rc_hba=$?
printf 'LISTEN_RC=%s\n' "${rc_listen}"
printf 'HBA_RC=%s\n' "${rc_hba}"
EOS
)"

scenario_backup_abort() {
  printf 'PostgreSQL backup abort\n'
  new_sandbox
  run_case "${CASE_BACKUP_ABORT}"
  check_nonzero "a failing backup aborts the listen_addresses change" "$(case_value LISTEN_RC)"
  check_nonzero "a failing backup aborts the access rule change" "$(case_value HBA_RC)"
  check_not_contains "the configuration file is left untouched" "$(cat "${MOCK_PSQL_CONF}")" "listen_addresses"
  check_not_contains "the access rules are left untouched" "$(cat "${MOCK_PSQL_HBA}")" "host pluglms pluglms"

  # With a working backup directory both changes are applied and backed up.
  new_sandbox
  run_case "${CASE_BACKUP_OK}"
  check_zero "the listen_addresses change succeeds with a working backup" "$(case_value LISTEN_RC)"
  check_zero "the access rule change succeeds with a working backup" "$(case_value HBA_RC)"
  check_contains "the new listen address is written" "$(cat "${MOCK_PSQL_CONF}")" "listen_addresses = 'localhost, 172.17.0.1'"
  check_contains "the access rule covers the Docker network" "$(cat "${MOCK_PSQL_HBA}")" "host pluglms pluglms 172.16.0.0/12 md5"
  check "a backup of the configuration file was written" "$(find "${SANDBOX}/backups" -name 'postgresql.conf.*.bak' | wc -l | tr -d ' ')" "1"
  check "a backup of the access rules was written" "$(find "${SANDBOX}/backups" -name 'pg_hba.conf.*.bak' | wc -l | tr -d ' ')" "1"
}

# ---------------------------------------------------------------------------
# 3. DATABASE_URL_CONTAINER
# ---------------------------------------------------------------------------

CASE_CONTAINER_URL="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
normalize_database_target
rc=0
ensure_container_database_url || rc=$?
printf 'RC=%s\n' "${rc}"
printf 'CONTAINER_URL=%s\n' "$(env_get DATABASE_URL_CONTAINER)"
EOS
)"

scenario_container_database_url() {
  printf 'DATABASE_URL_CONTAINER\n'
  new_sandbox
  run_case "${CASE_CONTAINER_URL}"
  check_zero "the container URL is written" "$(case_value RC)"
  check "the container URL points to the Docker bridge gateway" \
    "$(case_value CONTAINER_URL)" \
    "postgresql://pluglms:s3cret-pass@172.17.0.1:5432/pluglms?schema=public"

  # An external database is reachable from the containers as it is.
  new_sandbox
  sed -i 's#@127.0.0.1:#@db.example.com:#' "${SANDBOX}/.env"
  run_case "${CASE_CONTAINER_URL}"
  check_zero "the container URL is written for an external database" "$(case_value RC)"
  check "the external database URL is kept" \
    "$(case_value CONTAINER_URL)" \
    "postgresql://pluglms:s3cret-pass@db.example.com:5432/pluglms?schema=public"
}

# ---------------------------------------------------------------------------
# 4. the tools image pull
# ---------------------------------------------------------------------------

CASE_FETCH_IMAGE="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
GHCR_OWNER="masolutionexpert"
IMAGE_TAG="0.2.0-alpha.19"
rc=0
fetch_image || rc=$?
printf 'RC=%s\n' "${rc}"
printf 'ENV_TAG=%s\n' "$(env_get IMAGE_TAG)"
printf 'ENV_OWNER=%s\n' "$(env_get GHCR_OWNER)"
EOS
)"

scenario_tools_image_pull() {
  printf 'tools image pull\n'
  new_sandbox
  run_case "${CASE_FETCH_IMAGE}"
  local log_content
  log_content="$(cat "${MOCK_LOG}")"
  check_zero "both images are pulled" "$(case_value RC)"
  check_contains "the application image is pulled" "${log_content}" \
    "docker pull ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.19"
  check_contains "the tools image is pulled" "${log_content}" \
    "docker pull ghcr.io/masolutionexpert/pluglms-tools:0.2.0-alpha.19"
  check "the tag is stored in the .env" "$(case_value ENV_TAG)" "0.2.0-alpha.19"
  check "the owner is stored in the .env" "$(case_value ENV_OWNER)" "masolutionexpert"

  # A missing tools image must stop the update.
  new_sandbox
  export MOCK_PULL_FAIL_MATCH="pluglms-tools"
  run_case "${CASE_FETCH_IMAGE}"
  check_nonzero "a missing tools image aborts the pull" "$(case_value RC)"
  unset MOCK_PULL_FAIL_MATCH
}

# ---------------------------------------------------------------------------
# 5. the super-admin password rotation
# ---------------------------------------------------------------------------

CASE_ROTATE="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
do_rotate_password || rc=$?
printf 'RC=%s\n' "${rc}"
EOS
)"

scenario_password_rotation() {
  printf 'super-admin password rotation\n'
  new_sandbox
  run_case "${CASE_ROTATE}"
  check_zero "the rotation succeeds" "$(case_value RC)"

  local generated encrypted plain
  generated="$(printf '%s' "${CASE_OUTPUT}" | sed -n 's/.*super-admin password (shown once, store it now): //p' | head -n 1)"
  check "the new password is shown once" "$([[ -n "${generated}" ]] && printf 'yes' || printf 'no')" "yes"

  encrypted="$(grep -E '^SUPER_ADMIN_PASSWORD_ENCRYPTED=' "${SANDBOX}/.env" | cut -d= -f2-)"
  check "the encrypted password is stored in the .env" "$([[ -n "${encrypted}" ]] && printf 'yes' || printf 'no')" "yes"
  check_not_contains "the plain password is removed from the .env" "$(cat "${SANDBOX}/.env")" "SUPER_ADMIN_PASSWORD="

  plain="$(SETTINGS_ENCRYPTION_KEY="2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809" \
    node -e 'const { decryptSecret } = require(process.argv[1]); console.log(decryptSecret(process.argv[2]));' \
    "${REPO_ROOT}/prisma/admin-credentials.js" "${encrypted}")"
  check "the encrypted payload decrypts to the new password" "${plain}" "${generated}"

  local log_content
  log_content="$(cat "${MOCK_LOG}")"
  check_contains "the password is handed over through the environment" "${log_content}" \
    "compose-run service=migrate env=NEW_SUPER_ADMIN_PASSWORD"
  check_not_contains "the password is not passed on the command line" "${log_content}" "${generated}"
}

# ---------------------------------------------------------------------------
# 6. the SMS provider configuration
# ---------------------------------------------------------------------------

CASE_SMS="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
ensure_sms_configuration || rc=$?
printf 'RC=%s\n' "${rc}"
printf 'PROVIDER=%s\n' "$(env_get SMS_PROVIDER)"
printf 'ALLOW=%s\n' "$(env_get ALLOW_CONSOLE_SMS)"
EOS
)"

CASE_FRESH_ENV="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rm -f "${ENV_FILE}"
write_fresh_env
printf 'PROVIDER=%s\n' "$(env_get SMS_PROVIDER)"
printf 'ALLOW=%s\n' "$(env_get ALLOW_CONSOLE_SMS)"
EOS
)"

scenario_sms_configuration() {
  printf 'SMS provider configuration\n'

  # Without a provider the installer must not pick a driver on its own.
  new_sandbox
  run_case "${CASE_SMS}"
  check_nonzero "an empty provider is refused" "$(case_value RC)"
  check_contains "the error names the supported providers" "${CASE_OUTPUT}" "kavenegar"

  new_sandbox
  printf 'SMS_PROVIDER=kavenegar\n' >> "${SANDBOX}/.env"
  run_case "${CASE_SMS}"
  check_zero "kavenegar is accepted" "$(case_value RC)"

  # The console driver writes the one-time codes to the server log.
  new_sandbox
  printf 'SMS_PROVIDER=console\nALLOW_CONSOLE_SMS=false\n' >> "${SANDBOX}/.env"
  run_case "${CASE_SMS}"
  check_nonzero "the console provider is refused without the opt-in" "$(case_value RC)"
  check_contains "the error names the opt-in" "${CASE_OUTPUT}" "ALLOW_CONSOLE_SMS=true"

  new_sandbox
  printf 'SMS_PROVIDER=console\nALLOW_CONSOLE_SMS=true\n' >> "${SANDBOX}/.env"
  run_case "${CASE_SMS}"
  check_zero "the console provider is accepted with the opt-in" "$(case_value RC)"

  new_sandbox
  printf 'SMS_PROVIDER=twilio\n' >> "${SANDBOX}/.env"
  run_case "${CASE_SMS}"
  check_nonzero "an unknown provider is refused" "$(case_value RC)"

  new_sandbox
  printf 'SMS_PROVIDER=twilio\nALLOW_CONSOLE_SMS=maybe\n' >> "${SANDBOX}/.env"
  run_case "${CASE_SMS}"
  check_nonzero "an unusable opt-in is refused" "$(case_value RC)"

  # A fresh .env must not select the console driver.
  new_sandbox
  run_case "${CASE_FRESH_ENV}"
  check "a fresh .env selects kavenegar" "$(case_value PROVIDER)" "kavenegar"
  check "a fresh .env does not enable the console driver" "$(case_value ALLOW)" "false"
}

# ---------------------------------------------------------------------------
# 7. the mandatory backup, the rollback manifest and the schema-aware rollback
# ---------------------------------------------------------------------------

CASE_BACKUP_DUMP="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
do_backup || rc=$?
printf 'RC=%s\n' "${rc}"
printf 'FILE=%s\n' "${BACKUP_FILE}"
EOS
)"

CASE_BACKUP_FAILED="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
do_backup || rc=$?
printf 'RC=%s\n' "${rc}"
EOS
)"

CASE_MANIFEST_WRITE="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
do_backup || rc=$?
manifest=""
if [[ "${rc}" -eq 0 ]]; then
  manifest="$(write_rollback_manifest "${BACKUP_STAMP}" "${MOCK_TARGET_TAG}" "0.2.0-alpha.20" "${BACKUP_FILE}" "20240101000000_init")" || rc=$?
fi
printf 'RC=%s\n' "${rc}"
printf 'MANIFEST=%s\n' "${manifest}"
EOS
)"

CASE_MANIFEST_MISSING_DUMP="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
mkdir -p backups
write_rollback_manifest "20240101-000000" "${MOCK_TARGET_TAG}" "0.2.0-alpha.20" "backups/gone.sql" "20240101000000_init" >/dev/null
EOS
)"

CASE_FIND_MANIFEST="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
manifest="$(find_rollback_manifest "${MOCK_TARGET_TAG}")" || rc=$?
printf 'RC=%s\n' "${rc}"
printf 'MANIFEST=%s\n' "${manifest}"
EOS
)"

CASE_ROLLBACK_PLAN="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
rc=0
plan="$(rollback_schema_plan "${MOCK_TARGET_TAG}")" || rc=$?
printf 'RC=%s\n' "${rc}"
printf 'PLAN=%s\n' "${plan}"
EOS
)"

CASE_UPDATE_MANIFEST="$(cat <<'EOS'
set --
source "${INSTALLER_PATH}"
# The host steps are not part of this scenario: the backup, the manifest and
# the tag switch are.
bootstrap_host() { :; }
preflight() { :; }
ensure_database() { return 0; }
ensure_super_admin_credential() { return 0; }
wait_for_health() { return 0; }
TAG_OVERRIDE="0.2.0-alpha.20"
rc=0
( do_update ) || rc=$?
printf 'RC=%s\n' "${rc}"
EOS
)"

scenario_rollback_safety() {
  printf 'mandatory backup, rollback manifest and the schema-aware rollback\n'

  # The backup is restorable and the dump flags are recorded.
  new_sandbox
  run_case "${CASE_BACKUP_DUMP}"
  local log_content dump_file
  log_content="$(cat "${MOCK_LOG}")"
  dump_file="${SANDBOX}/$(case_value FILE)"
  check_zero "the backup succeeds" "$(case_value RC)"
  check_contains "the dump is restorable" "${log_content}" \
    "pg_dump --clean --if-exists --no-owner --no-privileges"
  check "the dump file exists" "$([[ -s "${dump_file}" ]] && printf 'yes' || printf 'no')" "yes"

  # A failing backup leaves no partial dump behind.
  new_sandbox
  export MOCK_PG_DUMP_FAIL="1"
  run_case "${CASE_BACKUP_FAILED}"
  check_nonzero "a failing dump aborts the backup" "$(case_value RC)"
  check "no partial dump is kept" \
    "$(find "${SANDBOX}/backups" -name 'pluglms-*.sql' 2>/dev/null | wc -l | tr -d ' ')" "0"
  unset MOCK_PG_DUMP_FAIL

  # The update takes the backup and writes the manifest of the change.
  new_sandbox
  printf 'SMS_PROVIDER=kavenegar\n' >> "${SANDBOX}/.env"
  run_case "${CASE_UPDATE_MANIFEST}"
  check_zero "the update succeeds" "$(case_value RC)"
  local manifest_content
  manifest_content="$(cat "${SANDBOX}"/backups/rollback-*.manifest 2>/dev/null || true)"
  check_contains "the manifest records the previous tag" "${manifest_content}" \
    "PREVIOUS_IMAGE_TAG=0.2.0-alpha.19"
  check_contains "the manifest records the target tag" "${manifest_content}" \
    "TARGET_IMAGE_TAG=0.2.0-alpha.20"
  check_contains "the manifest records the dump" "${manifest_content}" \
    "DUMP_FILE=backups/pluglms-"
  check_contains "the update takes the backup first" "$(cat "${MOCK_LOG}")" \
    "pg_dump --clean --if-exists --no-owner --no-privileges"

  # The manifest is found again for the tag it describes.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  run_case "${CASE_MANIFEST_WRITE}"
  check_zero "the manifest is written" "$(case_value RC)"
  local written_manifest
  written_manifest="$(case_value MANIFEST)"
  check_contains "the manifest names the previous tag" \
    "$(cat "${SANDBOX}/${written_manifest}")" "PREVIOUS_IMAGE_TAG=0.2.0-alpha.19"
  run_case "${CASE_FIND_MANIFEST}"
  check_zero "the manifest is found for the tag" "$(case_value RC)"
  check "the newest manifest is used" "$(case_value MANIFEST)" "${written_manifest}"
  export MOCK_TARGET_TAG="0.2.0-alpha.01"
  run_case "${CASE_FIND_MANIFEST}"
  check_nonzero "no manifest is found for an unknown tag" "$(case_value RC)"

  # A database that is not ahead of the image needs no restore.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  export MOCK_APPLIED_MIGRATIONS="20240101000000_init"
  export MOCK_IMAGE_MIGRATIONS="20240101000000_init
20240202000000_add_users"
  run_case "${CASE_ROLLBACK_PLAN}"
  check_zero "the compatible plan succeeds" "$(case_value RC)"
  check "the database is not ahead of the image" "$(case_value PLAN)" "compatible"

  # A database that is ahead of the image is restored from the dump of the tag.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  export MOCK_APPLIED_MIGRATIONS="20240101000000_init
20240202000000_add_users"
  export MOCK_IMAGE_MIGRATIONS="20240101000000_init"
  run_case "${CASE_MANIFEST_WRITE}"
  local restore_dump_file
  restore_dump_file="$(sed -n 's/^DUMP_FILE=//p' "${SANDBOX}/$(case_value MANIFEST)")"
  run_case "${CASE_ROLLBACK_PLAN}"
  check_zero "the restore plan succeeds" "$(case_value RC)"
  check "the restore plan names the dump of the tag" "$(case_value PLAN)" "restore:${restore_dump_file}"

  # Without a manifest the rollback is refused.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  export MOCK_APPLIED_MIGRATIONS="20240101000000_init
20240202000000_add_users"
  export MOCK_IMAGE_MIGRATIONS="20240101000000_init"
  run_case "${CASE_ROLLBACK_PLAN}"
  check "the rollback without a manifest is refused" "$(case_value RC)" "2"
  check "no plan is built without a manifest" "$(case_value PLAN)" ""

  # A manifest whose dump is gone is refused as well.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  export MOCK_APPLIED_MIGRATIONS="20240101000000_init
20240202000000_add_users"
  export MOCK_IMAGE_MIGRATIONS="20240101000000_init"
  run_case "${CASE_MANIFEST_MISSING_DUMP}"
  run_case "${CASE_ROLLBACK_PLAN}"
  check "the rollback with a missing dump is refused" "$(case_value RC)" "2"

  # An unknown state is refused too: the rollback never guesses.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  export MOCK_APPLIED_MIGRATIONS="20240101000000_init"
  export MOCK_IMAGE_MIGRATIONS="20240101000000_init"
  export MOCK_PSQL_FAIL_MATCH="_prisma_migrations"
  run_case "${CASE_ROLLBACK_PLAN}"
  check "an unknown database state is refused" "$(case_value RC)" "1"
  unset MOCK_PSQL_FAIL_MATCH

  # An image whose migrations cannot be read is an unknown state as well.
  new_sandbox
  export MOCK_TARGET_TAG="0.2.0-alpha.19"
  export MOCK_APPLIED_MIGRATIONS="20240101000000_init"
  export MOCK_IMAGE_MIGRATIONS_FAIL="1"
  run_case "${CASE_ROLLBACK_PLAN}"
  check "an unreadable image state is refused" "$(case_value RC)" "1"
}

# ---------------------------------------------------------------------------

printf 'PlugLMS installer harness (mock Docker)\n\n'
scenario_tag_derivation
scenario_backup_abort
scenario_container_database_url
scenario_tools_image_pull
scenario_password_rotation
scenario_sms_configuration
scenario_rollback_safety

printf '\n%s passed, %s failed\n' "${PASSED}" "${FAILED}"
[[ "${FAILED}" -eq 0 ]]
