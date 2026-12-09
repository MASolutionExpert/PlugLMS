# validation.sh — pure input validators. Every prompt re-prompts until one of
# these returns 0. No side effects, safe to unit-test with bats.
# shellcheck shell=bash disable=SC2034

REPLY_HINT=""

is_domain() {
  # is_domain <value> — one or more DNS labels, at least one dot, valid TLD-ish.
  local d="${1:-}"
  REPLY_HINT=""
  [ -n "${d}" ] || { REPLY_HINT="empty"; return 1; }
  [ "${#d}" -le 253 ] || { REPLY_HINT="longer than 253 chars"; return 1; }
  if ! printf '%s' "${d}" | grep -qE '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'; then
    REPLY_HINT="expected a name like lms.example.com (lowercase)"
    return 1
  fi
  return 0
}

is_domain_list() {
  # is_domain_list <value> — comma or space separated domains.
  local list="${1:-}" d
  REPLY_HINT=""
  [ -n "${list}" ] || { REPLY_HINT="empty"; return 1; }
  # shellcheck disable=SC2086
  for d in ${list//,/ }; do
    is_domain "${d}" || { REPLY_HINT="'${d}' is not a valid domain"; return 1; }
  done
  return 0
}

is_port() {
  local p="${1:-}"
  REPLY_HINT=""
  if ! printf '%s' "${p}" | grep -qE '^[0-9]+$'; then REPLY_HINT="not a number"; return 1; fi
  if [ "${p}" -lt 1 ] || [ "${p}" -gt 65535 ]; then REPLY_HINT="out of range 1-65535"; return 1; fi
  return 0
}

is_ip() {
  local ip="${1:-}" octet
  REPLY_HINT=""
  IFS='.' read -r -a octets <<< "${ip}" || true
  [ "${#octets[@]}" -eq 4 ] || { REPLY_HINT="expected 4 octets"; return 1; }
  for octet in "${octets[@]}"; do
    if ! printf '%s' "${octet}" | grep -qE '^[0-9]+$' || [ "${octet}" -gt 255 ] || [ "${#octet}" -gt 3 ]; then
      REPLY_HINT="'${octet}' is not an octet 0-255"
      return 1
    fi
  done
  return 0
}

is_yes_no() {
  case "${1:-}" in y|Y|yes|YES|n|N|no|NO) return 0 ;; *) REPLY_HINT="answer y or n"; return 1 ;; esac
}

is_tls_mode() {
  case "${1:-}" in
    letsencrypt|own|selfsigned|http) return 0 ;;
    *) REPLY_HINT="use letsencrypt, own, selfsigned or http"; return 1 ;;
  esac
}

is_source_mode() {
  case "${1:-}" in git|zip) return 0 ;; *) REPLY_HINT="use git or zip"; return 1 ;; esac
}

is_identifier() {
  # Postgres role/database name: lowercase, starts with a letter or _.
  local v="${1:-}"
  REPLY_HINT=""
  if ! printf '%s' "${v}" | grep -qE '^[a-z_][a-z0-9_]{0,62}$'; then
    REPLY_HINT="lowercase letters, digits and _ only, starting with a letter"
    return 1
  fi
  return 0
}

is_db_password() {
  # Printable ASCII without the quote characters; long enough for pg_hba.
  local v="${1:-}"
  REPLY_HINT=""
  [ "${#v}" -ge 12 ] || { REPLY_HINT="at least 12 characters"; return 1; }
  if printf '%s' "${v}" | grep -q "[^a-zA-Z0-9_.:@/#%^&*+=-]"; then
    REPLY_HINT="use letters, digits and . : @ / # % ^ & * + = _ - only"
    return 1
  fi
  return 0
}

is_hex() {
  printf '%s' "${1:-}" | grep -qE '^[0-9a-f]*$'
}

is_hex_len() {
  # is_hex_len <value> <length>
  [ "${#1}" -eq "${2}" ] && is_hex "${1}"
}

is_version() {
  # Accepts 1.2.3, v1.2.3, 1.2.3-alpha.1.
  printf '%s' "${1:-}" | grep -qE '^v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'
}

is_url() {
  printf '%s' "${1:-}" | grep -qE '^https?://[a-zA-Z0-9._:/-]+$'
}

is_path() {
  local p="${1:-}"
  REPLY_HINT=""
  case "${p}" in
    '') REPLY_HINT="a path is required here"; return 1 ;;
    /) REPLY_HINT="refusing the root path"; return 1 ;;
    *[\\\"]*) REPLY_HINT="quotes and backslashes are not allowed"; return 1 ;;
  esac
  case "${p}" in /*) return 0 ;; *) REPLY_HINT="must be an absolute path"; return 1 ;; esac
}

version_strip_v() {
  # version_strip_v <v1.2.3> → 1.2.3 (pure)
  local v="${1:-}"
  printf '%s' "${v#v}"
}
