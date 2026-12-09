# update.sh — update flow with backup + rollback, version compare, menu
# self-update. Depends on: log, run_silent, env, db, systemd, health, runtime.
# shellcheck shell=bash

installed_version() {
  # installed_version [dir] → package.json version of the installed app.
  local dir="${1:-${INSTALL_DIR}}"
  [ -f "${dir}/package.json" ] || return 1
  node -e "console.log(require('${dir}/package.json').version)" 2>/dev/null
}

latest_remote_tag() {
  # latest_remote_tag → newest tag on the remote repo, e.g. v0.2.0-alpha.23.
  # Reads the repo URL, not "origin": at install time no git repo exists yet
  # (regression: "git ls-remote origin" failed with exit 128 outside a repo).
  # Never fails: prints empty on error so the caller can die with one clear
  # message instead of the ERR trap firing inside a command substitution.
  local out rc=0
  out="$(git ls-remote --tags --refs "${REPO_URL}" 2>/dev/null)" || rc=$?
  if [ "${rc}" -ne 0 ]; then
    warn "git ls-remote failed (exit ${rc}) — cannot read tags from ${REPO_URL}."
    return 0
  fi
  printf '%s\n' "${out}" | awk -F'/' '{print $NF}' | sort -V | tail -1
}

install_clone_source() {
  # install_clone_source <tag> — populate INSTALL_DIR from the repo WITHOUT a
  # plain "git clone": logs/ and data/ already live inside INSTALL_DIR at
  # install time, so "git clone <url> <dir>" always failed with "fatal:
  # destination path … already exists and is not an empty directory". git init
  # + fetch + checkout works in a non-empty directory and leaves .git behind
  # for later updates. Git errors go through run_silent (logged, not
  # swallowed), and the fetch is retried for slow/filtered GitHub connections.
  local tag="$1" attempt
  run_silent "git init" git init -q -b main "${INSTALL_DIR}" || return 1
  if ! run_silent "git remote add origin" git -C "${INSTALL_DIR}" remote add origin "${REPO_URL}"; then
    run_silent "git remote set-url origin" git -C "${INSTALL_DIR}" remote set-url origin "${REPO_URL}" || return 1
  fi
  for attempt in 1 2 3; do
    if run_silent "git fetch ${tag} (attempt ${attempt}/3)" \
      git -C "${INSTALL_DIR}" fetch --force origin tag "${tag}"; then
      break
    fi
    if [ "${attempt}" = "3" ]; then
      fail "git fetch ${tag} failed after 3 attempts from ${REPO_URL}."
      return 1
    fi
    warn "git fetch failed (attempt ${attempt}/3) — retrying…"
    sleep "${CLONE_RETRY_PAUSE:-3}"
  done
  run_silent "git checkout ${tag}" git -C "${INSTALL_DIR}" checkout -f "${tag}" || return 1
  # Untracked strays go, but never data/ or logs/ (install log + app data).
  run_silent "git clean" git -C "${INSTALL_DIR}" clean -fd -e data -e logs || true
  return 0
}

version_newer() {
  # version_newer <a> <b> — 0 when a > b (dpkg is preinstalled on Debian/Ubuntu).
  local a="${1#v}" b="${2#v}"
  [ "$(dpkg --compare-versions "${a}" lt "${b}" && echo yes)" = "yes" ]
}

compare_versions() {
  # compare_versions <a> <b> → prints -1 | 0 | 1 (pure, used by tests via dpkg).
  local a="${1#v}" b="${2#v}"
  if dpkg --compare-versions "${a}" lt "${b}"; then printf -- '-1';
  elif dpkg --compare-versions "${a}" gt "${b}"; then printf '1';
  else printf '0'; fi
}

update_create_backup() {
  # update_create_backup → sets BACKUP_TIMESTAMP, BACKUP_PATH; DB + .env + commit.
  BACKUP_TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP_PATH="${BACKUP_DIR}/${BACKUP_TIMESTAMP}"
  mkdir -p "${BACKUP_PATH}"
  db_backup "${BACKUP_PATH}/database.sql"
  cp -a "${ENV_FILE}" "${BACKUP_PATH}/.env"
  chmod 600 "${BACKUP_PATH}/.env"
  if git -C "${INSTALL_DIR}" rev-parse HEAD >/dev/null 2>&1; then
    git -C "${INSTALL_DIR}" rev-parse HEAD > "${BACKUP_PATH}/commit.txt"
  fi
  info "Backup: ${BACKUP_PATH} (database + .env + commit)."
  prune_backups
}

prune_backups() {
  # prune_backups — keep the newest BACKUP_KEEP backups.
  [ -d "${BACKUP_DIR}" ] || return 0
  local keep="${BACKUP_KEEP:-5}"
  # shellcheck disable=SC2012
  ls -1dt "${BACKUP_DIR}"/*/ 2>/dev/null | tail -n +"$((keep + 1))" | while IFS= read -r old; do
    rm -rf "${old}"
    log_file "Pruned old backup: ${old}"
  done
}

update_has_migrations_run() {
  # Marker set right before migrations run, for the rollback decision.
  [ -f "${INSTALL_DIR}/.pluglms-migrate-started" ]
}

update_rollback() {
  # update_rollback — bring the server back to the pre-update state.
  warn "Update failed — rolling back."
  svc_stop
  if [ -n "${BACKUP_PATH:-}" ] && [ -f "${BACKUP_PATH}/commit.txt" ]; then
    local prev_commit
    prev_commit="$(cat "${BACKUP_PATH}/commit.txt")"
    info "Restoring source to ${prev_commit}…"
    git -C "${INSTALL_DIR}" fetch origin main >/dev/null 2>&1 || true
    git -C "${INSTALL_DIR}" checkout -f "${prev_commit}" >/dev/null 2>&1 || true
    git -C "${INSTALL_DIR}" clean -fd -e data -e logs >/dev/null 2>&1 || true
        # BUILD_COMMANDS may hold shell syntax (&&) and runs via bash -c.
    ( cd "${INSTALL_DIR}" && run_silent "rollback build" bash -c "${BUILD_COMMANDS}" ) || true
  fi
  if update_has_migrations_run && [ -f "${BACKUP_PATH:-}/database.sql" ]; then
    warn "Migrations had started — restoring the database backup."
    db_restore "${BACKUP_PATH}/database.sql" || warn "Database restore had errors; inspect the log."
  fi
  svc_start
  if wait_health 60; then
    warn "Rollback complete — the previous version is serving again."
  else
    fail "Rollback finished but the app is not healthy. Inspect: pluglms-deploy → 9 (Logs)."
  fi
}

update_verify_target() {
  # update_verify_target <tag> — refuse to deploy a downgrade or the same tag.
  local target="$1" current
  current="$(installed_version "${INSTALL_DIR}")" \
    || die "Cannot read the installed version — is ${INSTALL_DIR} populated?"
  case "$(compare_versions "${current}" "${target#v}")" in
    -1) info "Update: ${current} → ${target#v}." ;;
    0)  info "Already at ${target#v}. Nothing to do."; return 1 ;;
    *)  die "Refusing to downgrade from ${current} to ${target#v}." ;;
  esac
}

update_target() {
  # update_target → resolved tag: UPDATE_TAG env override, else latest tag.
  if [ -n "${UPDATE_TAG:-}" ]; then printf '%s' "${UPDATE_TAG}"; return 0; fi
  latest_remote_tag
}

update_do() {
  # update_do [tag] — full update: backup → stop → source → build → migrate →
  # seed → units → start → health; rollback on failure.
  local tag="${1:-$(update_target)}"
  [ -n "${tag}" ] || die "No tags found on ${REPO_URL}. Set UPDATE_TAG=vX.Y.Z to pin one."
  update_verify_target "${tag}" || return 0
  update_create_backup

  svc_stop
  if ! update_fetch_source "${tag}"; then update_rollback; return 1; fi

  : > "${INSTALL_DIR}/.pluglms-migrate-started"
  # BUILD_COMMANDS may hold shell syntax (&&) and runs via bash -c.
  if ! ( cd "${INSTALL_DIR}" && run_silent "install deps + build" bash -c "${BUILD_COMMANDS}" ); then
    update_rollback; return 1
  fi
  rm -f "${INSTALL_DIR}/.pluglms-migrate-started"

  db_migrate
  db_seed
  env_set "APP_PORT" "${APP_PORT}"
  chown_app
  unit_write
  svc_start
  if ! wait_health; then
    update_rollback; return 1
  fi
  success_frame "Update complete" \
    "Version: $(installed_version "${INSTALL_DIR}")" \
    "Backup if you need to undo: ${BACKUP_PATH}"
}

update_fetch_source() {
  # update_fetch_source <tag> — git checkout of the tag; keeps data/.env/logs.
  local tag="$1"
  info "Fetching ${tag}…"
  git -C "${INSTALL_DIR}" fetch origin tag "${tag}" --force || { fail "git fetch ${tag} failed."; return 1; }
  if [ -n "$(git -C "${INSTALL_DIR}" status --porcelain 2>/dev/null | head -1)" ]; then
    warn "Local changes in ${INSTALL_DIR}; a hard checkout will discard them."
    ask_yes_no "Discard local changes and continue?" n PLUGLMS_DISCARD_LOCAL || return 1
  fi
  git -C "${INSTALL_DIR}" checkout -f "${tag}" || { fail "git checkout ${tag} failed."; return 1; }
  git -C "${INSTALL_DIR}" clean -fd -e data -e logs >/dev/null 2>&1 || true
  return 0
}

menu_self_update() {
  # menu_self_update — replace the menu command with the newest install.sh.
  local remote="/tmp/pluglms-deploy.new" local_v remote_v
  info "Checking for a newer menu command…"
  fetch_url "${REPO_RAW_BASE}/scripts/install.sh" "${remote}"
  remote_v="$(grep -m1 '^# pluglms-deploy-version:' "${remote}" | awk '{print $NF}')"
  local_v="$(grep -m1 '^# pluglms-deploy-version:' "${0}" | awk '{print $NF}')"
  case "$(compare_versions "${local_v}" "${remote_v}")" in
    -1)
      bash -n "${remote}" || die "The downloaded menu command failed a syntax check — not installed."
      install -m 755 "${remote}" "${GLOBAL_COMMAND}"
      rm -f "${remote}"
      info "Menu command updated ${local_v} → ${remote_v}. Start it again with '${GLOBAL_COMMAND}'."
      ;;
    0) info "The menu command is already at ${local_v}." ;;
    *) info "The installed menu command (${local_v}) is newer than main (${remote_v}) — kept." ;;
  esac
}
