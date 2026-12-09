#!/usr/bin/env bash
# Test harness for deploy/install.sh (installer v3).
#
# It runs the installer against mock binaries (deploy/tests/mockbin): a Docker
# CLI that never touches a daemon, a curl that answers the health check, and an
# id that reports root. Each case copies the installer into a sandbox and runs
# it as a real process, then asserts on the exit code, the output and the files
# the installer wrote.
#
# What v3 must prove:
#   * explicit subcommands, no interactive menu, usage on no arguments (exit 2)
#   * the installer never calls apt, systemctl or service (no package installs)
#   * every pull is GHCR-only; Docker Hub is never contacted
#   * the Docker Root Dir read-only condition fails before anything is changed
#   * the generated .env is 0600 and the super-admin password is stored only
#     encrypted (the harness decrypts it and compares it to the printed value)
#   * update/backup/restore/status/doctor/uninstall work through Compose v2
#
# Usage: bash deploy/tests/run-installer-tests.sh
set -uo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${HERE}/../.." && pwd)"
MOCKBIN="${HERE}/mockbin"

PASS_COUNT=0
FAIL_COUNT=0

# ------------------------------------------------------------- sandboxing --
new_sandbox() {
  SANDBOX="$(mktemp -d /tmp/pluglms-installer-test.XXXXXX)"
  mkdir -p "${SANDBOX}/deploy" "${SANDBOX}/prisma" "${SANDBOX}/docker-root" "${SANDBOX}/bin"
  cp "${REPO_ROOT}/deploy/install.sh" "${SANDBOX}/deploy/install.sh"
  cp "${REPO_ROOT}/deploy/compose.yml" "${SANDBOX}/deploy/compose.yml"
  cp "${HERE}/encrypt-password.js" "${SANDBOX}/deploy/tests-encrypt-password.js"
  mkdir -p "${SANDBOX}/deploy/tests"
  mv "${SANDBOX}/deploy/tests-encrypt-password.js" "${SANDBOX}/deploy/tests/encrypt-password.js"
  cp "${REPO_ROOT}/prisma/admin-credentials.js" "${SANDBOX}/prisma/admin-credentials.js"
  for tool in docker curl id; do
    ln -s "${MOCKBIN}/${tool}" "${SANDBOX}/bin/${tool}"
  done
  : > "${SANDBOX}/mock.log"
  export MOCK_LOG="${SANDBOX}/mock.log"
  export MOCK_DOCKER_ROOT_DIR="${SANDBOX}/docker-root"
  export MOCK_REPO_ROOT="${SANDBOX}"
  export MOCK_HEALTH_OK=1
  export PLUGLMS_HEALTH_ATTEMPTS=2
  export PLUGLMS_HEALTH_INTERVAL=0
  export PLUGLMS_ENV_FILE="${SANDBOX}/deploy/.env"
  export PLUGLMS_COMPOSE_FILE="${SANDBOX}/deploy/compose.yml"
  export PLUGLMS_STATE_DIR="${SANDBOX}/deploy/state"
  export PATH="${SANDBOX}/bin:${PATH}"
}

# Runs the installer as a real command in the sandbox.
run_installer() {
  OUT="$(bash "${SANDBOX}/deploy/install.sh" "$@" 2>&1)"; RC=$?
}

# Sources the installer to call internal functions directly (GHCR guard).
source_installer() {
  ( export PATH="${SANDBOX}/bin:${PATH}"
    source "${SANDBOX}/deploy/install.sh"
    pull_image "$1" ) 2>&1
}

# ------------------------------------------------------------- assertions --
fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  printf 'FAIL %s\n' "$1"
  if [ -n "${2:-}" ]; then printf '  %s\n' "$2"; fi
}

pass() {
  PASS_COUNT=$((PASS_COUNT + 1))
  printf 'ok   %s\n' "$1"
}

expect_rc() {
  [ "$RC" = "$1" ] && pass "$2" || fail "$2" "expected exit $1, got $RC"
}

expect_contains() {
  case "$OUT" in *"$1"*) pass "$2" ;; *) fail "$2" "output does not contain: $1" ;; esac
}

expect_absent() {
  case "$OUT" in *"$1"*) fail "$2" "output must not contain: $1" ;; *) pass "$2" ;; esac
}

log_contains() {
  grep -q "$1" "${MOCK_LOG}" && pass "$2" || fail "$2" "mock log misses: $1"
}

log_absent() {
  if grep -q "$1" "${MOCK_LOG}"; then fail "$2" "mock log must not contain: $1"; else pass "$2"; fi
}

file_contains() {
  grep -q "$1" "$2" && pass "$3" || fail "$3" "$2 misses: $1"
}

# ------------------------------------------------------------------ cases --
case_no_args_exits_2() {
  run_installer
  expect_rc 2 "no args exits 2"
  expect_contains "PlugLMS installer v3" "no args prints usage"
  expect_contains "Usage: sudo install.sh" "usage shows the command form"
  expect_contains "install   [--tag TAG]" "usage lists install"
}

case_unknown_command_fails() {
  run_installer upgrade
  expect_rc 1 "unknown command exits 1"
  expect_contains "Unknown command: upgrade" "unknown command reported"
  expect_contains "Usage: sudo install.sh" "usage follows the error"
}

case_not_root_fails() {
  MOCK_ID_UID=1000 run_installer install
  expect_rc 1 "install without root exits 1"
  expect_contains "Run as root" "not-root preflight message"
}

case_no_docker_fails_without_apt() {
  # Simulate a host without Docker Engine: shadow every binary on the current
  # PATH except the docker* family. /usr/bin:/bin alone is not enough — on
  # GitHub runners /usr/bin/docker exists and would pass `have docker`.
  mkdir -p "${SANDBOX}/bin-min"
  ln -s "${MOCKBIN}/id" "${SANDBOX}/bin-min/id"
  ln -s "${MOCKBIN}/curl" "${SANDBOX}/bin-min/curl"
  local docker_dir="" dir file base
  if command -v docker >/dev/null 2>&1; then
    docker_dir="$(dirname "$(command -v docker)")"
  fi
  local IFS=:
  for dir in ${PATH}; do
    unset IFS
    [ -n "${docker_dir}" ] && [ "${dir}" = "${docker_dir}" ] && continue
    [ -d "${dir}" ] || continue
    for file in "${dir}"/*; do
      [ -f "${file}" ] || continue
      base="$(basename "${file}")"
      case "${base}" in docker|dockerd|docker-compose|docker-credential-*) continue ;; esac
      [ -e "${SANDBOX}/bin-min/${base}" ] || ln -s "${file}" "${SANDBOX}/bin-min/${base}" 2>/dev/null || true
    done
  done
  OUT="$(PATH="${SANDBOX}/bin-min" bash "${SANDBOX}/deploy/install.sh" install 2>&1)"; RC=$?
  expect_rc 1 "missing Docker exits 1"
  expect_contains "Docker Engine is not installed" "missing Docker message"
  expect_contains "never installs packages itself" "no package manager promise"
  expect_absent "apt-get install" "no apt suggestion in output"
  grep -Eq 'apt-get|apt install|apt-cache' "${SANDBOX}/deploy/install.sh" \
    && fail "installer source has no apt call" "apt invocation found in install.sh" \
    || pass "installer source has no apt call"
}

case_daemon_unreachable_fails() {
  MOCK_DOCKER_INFO_FAIL=1 run_installer install
  expect_rc 1 "unreachable daemon exits 1"
  expect_contains "not running or not reachable" "daemon preflight message"
}

case_compose_missing_fails() {
  MOCK_COMPOSE_MISSING=1 run_installer install
  expect_rc 1 "missing Compose v2 exits 1"
  expect_contains "Docker Compose v2 is not available" "compose preflight message"
}

case_readonly_docker_root_fails() {
  MOCK_DOCKER_ROOT_DIR="/proc/pluglms-no-write" run_installer install
  expect_rc 1 "read-only Docker Root Dir exits 1"
  expect_contains "read-only file system" "read-only message quotes the daemon error"
  expect_contains "docker pull hello-world" "read-only message tells how to verify"
  expect_contains "/etc/docker/daemon.json" "read-only message names data-root fix"
  expect_absent "Wrote" "nothing was written before the failure"
}

case_install_full_flow() {
  run_installer install
  expect_rc 0 "install exits 0"
  expect_contains "Preflight" "install runs preflight"
  expect_contains "Health check passed" "install waits for health"
  for image in "ghcr.io/${OWNER:-masolutionexpert}/pluglms:0.2.0-alpha.22" \
               "ghcr.io/${OWNER:-masolutionexpert}/pluglms-tools:0.2.0-alpha.22" \
               "ghcr.io/${OWNER:-masolutionexpert}/pluglms-postgres:16-alpine"; do
    log_contains "docker pull ${image}" "install pulls ${image}"
  done
  log_absent "docker pull docker.io" "no Docker Hub pull"
  log_absent "apt-get" "no apt call"
  log_absent "systemctl" "no systemctl call"
  log_contains "compose-up " "compose up ran"
  log_contains "compose-run service=migrate" "encryption helper ran in tools container"
  file_contains "IMAGE_TAG=0.2.0-alpha.22" "${PLUGLMS_ENV_FILE}" "env has IMAGE_TAG"
  file_contains "SUPER_ADMIN_USERNAME=admin" "${PLUGLMS_ENV_FILE}" "env has admin username"
  file_contains "^POSTGRES_PASSWORD=" "${PLUGLMS_ENV_FILE}" "env has database password"
  file_contains "DATABASE_URL=postgresql://pluglms:" "${PLUGLMS_ENV_FILE}" "env has database URL"
  [ ! -e "${PLUGLMS_ENV_FILE}" ] || [ "$(stat -c %a "${PLUGLMS_ENV_FILE}")" = "600" ] \
    && pass "env file is 0600" \
    || fail "env file is 0600" "mode is $(stat -c %a "${PLUGLMS_ENV_FILE}")"
  if grep -q "^SUPER_ADMIN_PASSWORD=" "${PLUGLMS_ENV_FILE}"; then
    fail "plain super-admin password is not stored" "SUPER_ADMIN_PASSWORD found in env"
  else
    pass "plain super-admin password is not stored"
  fi
  local encrypted printed
  encrypted="$(sed -n 's/^SUPER_ADMIN_PASSWORD_ENCRYPTED=//p' "${PLUGLMS_ENV_FILE}" | tail -n 1)"
  printed="$(printf '%s\n' "$OUT" | sed -n 's/^.*Super admin password: //p' | awk '{print $1}')"
  if [ -n "$encrypted" ] && [ -n "$printed" ]; then
    local decrypted
    decrypted="$(SETTINGS_ENCRYPTION_KEY="$(sed -n 's/^SETTINGS_ENCRYPTION_KEY=//p' "${PLUGLMS_ENV_FILE}" | tail -n 1)" \
      SUPER_ADMIN_PASSWORD_ENCRYPTED="${encrypted}" \
      node -e 'const c=require(process.argv[1]);console.log(c.decryptSecret(process.env.SUPER_ADMIN_PASSWORD_ENCRYPTED))' \
      "${SANDBOX}/prisma/admin-credentials.js")"
    [ "$decrypted" = "$printed" ] \
      && pass "stored cipher decrypts to the printed password" \
      || fail "stored cipher decrypts to the printed password" "got '${decrypted:-none}'"
  else
    fail "stored cipher decrypts to the printed password" "missing cipher or printed password"
  fi
  if grep -q "^NEW_SUPER_ADMIN_PASSWORD=" "${PLUGLMS_ENV_FILE}"; then
    fail "temp password key removed from env" "NEW_SUPER_ADMIN_PASSWORD still present"
  else
    pass "temp password key removed from env"
  fi
}

case_install_is_idempotent() {
  run_installer install >/dev/null 2>&1
  local pg_before
  pg_before="$(sed -n 's/^POSTGRES_PASSWORD=//p' "${PLUGLMS_ENV_FILE}" | tail -n 1)"
  run_installer install
  expect_rc 0 "second install exits 0"
  local pg_after
  pg_after="$(sed -n 's/^POSTGRES_PASSWORD=//p' "${PLUGLMS_ENV_FILE}" | tail -n 1)"
  [ "$pg_before" = "$pg_after" ] \
    && pass "second install keeps the generated secrets" \
    || fail "second install keeps the generated secrets" "POSTGRES_PASSWORD changed"
  expect_contains "Existing" "second install reports existing env"
}

case_update_bumps_tag() {
  run_installer install >/dev/null 2>&1
  : > "${MOCK_LOG}"
  run_installer update --tag 0.2.0-alpha.21
  expect_rc 0 "update exits 0"
  file_contains "IMAGE_TAG=0.2.0-alpha.21" "${PLUGLMS_ENV_FILE}" "update rewrites IMAGE_TAG"
  log_contains "docker pull ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.21" "update pulls the new tag"
  log_contains "compose-up " "update restarts the stack"
  expect_contains "0.2.0-alpha.22 -> 0.2.0-alpha.21" "update reports old and new tag"
}

case_update_requires_env() {
  run_installer update
  expect_rc 1 "update without install exits 1"
  expect_contains "Run 'install.sh install' first" "update asks for install first"
  expect_contains "No environment file at" "update names the missing env file"
}

case_backup_and_restore() {
  run_installer install >/dev/null 2>&1
  : > "${MOCK_LOG}"
  run_installer backup
  expect_rc 0 "backup exits 0"
  log_contains "compose-exec service=db cmd=pg_dump" "backup runs pg_dump in the db container"
  local dump
  dump="$(find "${PLUGLMS_STATE_DIR}/backups" -name 'pluglms-backup-*.sql' | head -n 1)"
  [ -n "$dump" ] && pass "backup file created" || fail "backup file created" "no dump found"
  grep -q "PostgreSQL database dump" "$dump" || fail "dump has content" "dump is empty"
  : > "${MOCK_LOG}"
  PLUGLMS_ASSUME_YES=1 run_installer restore --file "$dump"
  expect_rc 0 "restore exits 0"
  log_contains "compose-exec service=db cmd=psql" "restore pipes the dump into psql"
}

case_doctor_reports_root_dir() {
  run_installer install >/dev/null 2>&1
  : > "${MOCK_LOG}"
  run_installer doctor
  expect_rc 0 "doctor exits 0"
  expect_contains "Docker Root Dir writable: YES" "doctor reports writable root dir"
  expect_contains "GHCR pull: OK" "doctor probes a GHCR pull"
  MOCK_DOCKER_ROOT_DIR="/proc/pluglms-no-write" run_installer doctor
  expect_contains "Docker Root Dir writable: NO" "doctor reports an unwritable root dir"
}

case_uninstall_and_purge() {
  run_installer install >/dev/null 2>&1
  : > "${MOCK_LOG}"
  run_installer uninstall
  expect_rc 0 "uninstall exits 0"
  log_contains "compose-down --remove-orphans" "uninstall stops the stack"
  [ -f "${PLUGLMS_ENV_FILE}" ] && pass "uninstall keeps the env file" || fail "uninstall keeps the env file"
  : > "${MOCK_LOG}"
  PLUGLMS_ASSUME_YES=1 run_installer uninstall --purge
  expect_rc 0 "uninstall --purge exits 0"
  log_contains "compose-down -v" "purge removes volumes"
  [ ! -f "${PLUGLMS_ENV_FILE}" ] && pass "purge removes the env file" || fail "purge removes the env file"
}

case_ghcr_only_guard() {
  OUT="$(source_installer 'docker.io/library/postgres:16-alpine')"; RC=$?
  expect_rc 1 "non-GHCR pull is refused"
  expect_contains "Refusing non-GHCR image" "guard message names the image"
}

case_help_exits_zero() {
  run_installer help
  expect_rc 0 "help exits 0"
  expect_contains "restore   --file FILE" "help lists restore"
}

# ------------------------------------------------------------------- main --
for case_fn in \
  case_no_args_exits_2 \
  case_unknown_command_fails \
  case_not_root_fails \
  case_no_docker_fails_without_apt \
  case_daemon_unreachable_fails \
  case_compose_missing_fails \
  case_readonly_docker_root_fails \
  case_install_full_flow \
  case_install_is_idempotent \
  case_update_bumps_tag \
  case_update_requires_env \
  case_backup_and_restore \
  case_doctor_reports_root_dir \
  case_uninstall_and_purge \
  case_ghcr_only_guard \
  case_help_exits_zero; do
  new_sandbox
  "$case_fn"
done

rm -rf "${SANDBOX}" 2>/dev/null || true
printf '\n%d passed, %d failed\n' "$PASS_COUNT" "$FAIL_COUNT"
[ "$FAIL_COUNT" -eq 0 ]
