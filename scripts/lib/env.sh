# env.sh — safe .env read/write. Values are single-quoted with internal single
# quotes doubled, so no value can break out or expand twice through nested
# shells. The file is always written with mode 0600.
# shellcheck shell=bash

env_get() {
  # env_get <KEY> [file] — prints the value, empty when absent. Pure.
  local key="$1" file="${2:-${ENV_FILE:-/opt/pluglms/.env}}" line
  [ -f "${file}" ] || return 0
  line="$(grep -E "^${key}=" "${file}" | tail -1 || true)"
  line="${line#*=}"
  # Strip one pair of surrounding single quotes and unescape ''.
  if [ "${line#\'}" != "${line}" ] && [ "${line%\'}" != "${line}" ] && [ "${#line}" -ge 2 ]; then
    line="${line#\'}"
    line="${line%\'}"
    line="${line//\'\'/\'}"
  fi
  printf '%s' "${line}"
}

env_has() {
  # env_has <KEY> [file] — 0 when a non-empty value exists.
  [ -n "$(env_get "$@")" ]
}

env_escape() {
  # env_escape <value> — pure: quote for a single-quoted .env value.
  local v="$1"
  v="${v//\'/\'\'}"
  printf "'%s'" "${v}"
}

env_set() {
  # env_set <KEY> <value> [file] — idempotent; never overwrites with empty.
  local key="$1" value="$2" file="${3:-${ENV_FILE:-/opt/pluglms/.env}}"
  [ -n "${value}" ] || { warn "env_set ${key}: refusing to write an empty value."; return 1; }
  [ -f "${file}" ] || { mkdir -p "$(dirname "${file}")"; : > "${file}"; }
  local tmp="${file}.tmp.$$"
  if grep -qE "^${key}=" "${file}"; then
    grep -vE "^${key}=" "${file}" > "${tmp}" || true
    printf '%s=%s\n' "${key}" "$(env_escape "${value}")" >> "${tmp}"
  else
    cp "${file}" "${tmp}"
    printf '%s=%s\n' "${key}" "$(env_escape "${value}")" >> "${tmp}"
  fi
  mv "${tmp}" "${file}"
  chmod 600 "${file}"
}

env_comment() {
  # env_comment <text> [file] — append a comment line.
  local text="$1" file="${2:-${ENV_FILE:-/opt/pluglms/.env}}"
  [ -f "${file}" ] || { mkdir -p "$(dirname "${file}")"; : > "${file}"; }
  printf '# %s\n' "${text}" >> "${file}"
}

env_export_body() {
  # env_export_body [file] — print KEY=VALUE lines (no quotes) for sourcing.
  # Only used by the installer itself to load answers back; never printed to
  # the screen unmasked.
  local file="${1:-${ENV_FILE:-/opt/pluglms/.env}}" line
  [ -f "${file}" ] || return 0
  while IFS= read -r line; do
    case "${line}" in ''|'#'*) continue ;; esac
    local key="${line%%=*}" value="${line#*=}"
    value="${value#\'}"; value="${value%\'}"; value="${value//\'\'/\'}"
    printf '%s=%s\n' "${key}" "${value}"
  done < "${file}"
}
