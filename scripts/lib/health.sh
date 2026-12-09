# health.sh — /api/health polling. A start counts as healthy only when the
# app answers (the endpoint itself verifies its own DB dependency).
# shellcheck shell=bash disable=SC2034

health_url() {
  # health_url <port> — pure.
  printf 'http://127.0.0.1:%s%s' "$1" "${HEALTH_PATH}"
}

health_probe() {
  # health_probe <port> → prints the HTTP code (000 when unreachable).
  local port="$1" url code
  url="$(health_url "${port}")"
  if command -v curl >/dev/null 2>&1; then
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${url}" 2>/dev/null || printf 000)"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 5 -O /dev/null "${url}" 2>/dev/null && code=200 || code=000
  else
    code="$(node -e "fetch('${url}').then(r=>console.log(r.status)).catch(()=>console.log('000'))" 2>/dev/null || printf 000)"
  fi
  printf '%s' "${code}"
}

wait_health() {
  # wait_health [timeout] [start-msg] — poll until the app answers; print
  # recent logs once when it never comes up. Returns 1 (caller decides).
  local timeout="${1:-${HEALTH_TIMEOUT}}" port
  port="$(process_entry 1 | cut -d'|' -f4)"
  local waited=0 code
  info "Waiting for ${APP_DISPLAY_NAME} to become healthy (up to ${timeout}s)…"
  while [ "${waited}" -lt "${timeout}" ]; do
    code="$(health_probe "${port}")"
    case "${code}" in
      200|301|302)
        info "Health check passed (HTTP ${code}) after ${waited}s."
        return 0
        ;;
    esac
    sleep 3
    waited=$((waited + 3))
  done
  warn "The app did not answer ${HEALTH_PATH} within ${timeout}s (last code: ${code})."
  return 1
}

health_report_failure() {
  # health_report_failure — what to look at when the service is not healthy.
  warn "Recent service logs (last 30 lines):"
  journalctl -u "${APP_NAME}.service" -n 30 --no-pager 2>/dev/null | tail -30 || true
  warn "Full logs: 'pluglms-deploy' → option 9 (Logs), or: journalctl -u ${APP_NAME}.service -f"
}
