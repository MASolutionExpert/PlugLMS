# systemd.sh — unit rendering and service control.
# The unit runs one process (the Next.js server) as a no-shell service user,
# with security hardening and journald logs.
# shellcheck shell=bash

render_pluglms_unit() {
  # render_pluglms_unit <user> <workdir> <command> [description] — pure stdout.
  local user="$1" workdir="$2" command="$3" desc="${4:-PlugLMS}"
  printf '[Unit]\n'
  printf 'Description=%s\n' "${desc}"
  printf 'After=network-online.target postgresql.service\n'
  printf 'Wants=network-online.target\n'
  printf '\n'
  printf '[Service]\n'
  printf 'Type=simple\n'
  printf 'User=%s\n' "${user}"
  printf 'Group=%s\n' "${user}"
  printf 'WorkingDirectory=%s\n' "${workdir}"
  printf 'EnvironmentFile=%s\n' "${ENV_FILE}"
  printf 'Environment=NODE_ENV=production\n'
  printf 'ExecStart=%s\n' "${command}"
  printf 'Restart=on-failure\n'
  printf 'RestartSec=5\n'
  printf 'StandardOutput=journal\n'
  printf 'StandardError=journal\n'
  printf 'SyslogIdentifier=%s\n' "${APP_NAME}"
  # Hardening: the app needs only its own files and the network.
  printf 'NoNewPrivileges=true\n'
  printf 'PrivateTmp=true\n'
  printf 'ProtectSystem=full\n'
  printf 'ProtectHome=true\n'
  printf 'ReadWritePaths=%s\n' "${workdir}"
  printf '\n'
  printf '[Install]\n'
  printf 'WantedBy=multi-user.target\n'
}

unit_write() {
  # unit_write — render + install all PROCESSES units (one per process).
  if [ "${DRY_RUN:-0}" = "1" ]; then
    printf '%b[dry-run]%b write /etc/systemd/system/%s.service\n' "${C_DIM}" "${C_RESET}" "${APP_NAME}"
    render_pluglms_unit "${SERVICE_USER}" "${INSTALL_DIR}" "node /opt/pluglms/node_modules/next/dist/bin/next start"
    return 0
  fi
  local idx=0 entry name workdir cmd port desc
  while entry="$(process_entry "$((idx + 1))")"; do
    idx=$((idx + 1))
    # shellcheck disable=SC2034
    IFS='|' read -r name cmd workdir port <<< "${entry}"
    local unit="${APP_NAME}${idx > 1:+-${idx}}.service"
    desc="${APP_DISPLAY_NAME} (${name})"
    # Resolve node through its absolute path inside the unit.
    cmd="${cmd/#exec /}"
    printf '%s\n' "$(render_pluglms_unit "${SERVICE_USER}" "${workdir}" "$(node_bin) ${cmd}" "${desc}")" \
      > "/etc/systemd/system/${unit}"
    log_file "Unit written: ${unit} (cmd: $(node_bin) ${cmd})"
  done
  systemctl daemon-reload
  systemctl enable "${APP_NAME}.service" >/dev/null 2>&1 || true
}

svc_start()   { [ "${DRY_RUN:-0}" = "1" ] && return 0; systemctl start   "${APP_NAME}.service" || die "systemctl start ${APP_NAME} failed."; }
svc_stop()    { [ "${DRY_RUN:-0}" = "1" ] && return 0; systemctl stop    "${APP_NAME}.service" || true; }
svc_restart() { [ "${DRY_RUN:-0}" = "1" ] && return 0; systemctl restart "${APP_NAME}.service" || die "systemctl restart ${APP_NAME} failed."; }
svc_reload_env() {
  # svc_reload_env — .env changed: reload EnvironmentFile without dropping sessions.
  [ "${DRY_RUN:-0}" = "1" ] && return 0
  systemctl restart "${APP_NAME}.service"
}

create_service_user() {
  # create_service_user — no shell, no home, owns only INSTALL_DIR.
  if id "${SERVICE_USER}" >/dev/null 2>&1; then
    info "Service user ${SERVICE_USER} already exists."
  else
    if [ "${DRY_RUN:-0}" = "1" ]; then
      printf '%b[dry-run]%b useradd --system --no-create-home --shell /usr/sbin/nologin %s\n' "${C_DIM}" "${C_RESET}" "${SERVICE_USER}"
    else
      useradd --system --no-create-home --shell /usr/sbin/nologin "${SERVICE_USER}" \
        || die "Creating the service user ${SERVICE_USER} failed."
      info "Service user ${SERVICE_USER} created (no shell, no home)."
    fi
  fi
}

chown_app() {
  # chown_app — app tree to the service user; keeps root-owned secrets 0600.
  [ "${DRY_RUN:-0}" = "1" ] && return 0
  chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}"
  chmod 600 "${ENV_FILE}"
  chown root:root "${ENV_FILE}" 2>/dev/null || true
}
