# secrets.sh — generation, validation and handling rules.
# Rules (from the prompt, §5): /dev/urandom only; validate with a regex before
# use; never rotate a live secret; generate only when no source exists and the
# database is provably fresh; warn about data-encrypting keys; never on a
# command line that is logged.
# shellcheck shell=bash

rand_bytes_hex() {
  # rand_bytes_hex <n-bytes> → 2n hex chars.
  local n="${1:-32}" out=""
  if command -v openssl >/dev/null 2>&1; then
    out="$(openssl rand -hex "${n}" 2>/dev/null || true)"
  fi
  if [ -z "${out}" ]; then
    # Fallback without openssl: od over /dev/urandom.
    out="$(od -An -tx1 -N "${n}" /dev/urandom | tr -d ' \n')"
  fi
  printf '%s' "${out}"
}

rand_b64url() {
  # rand_b64url <n-bytes> → URL-safe base64 (no padding) of n bytes.
  local n="${1:-24}" out=""
  if command -v openssl >/dev/null 2>&1; then
    out="$(openssl rand -base64 "${n}" 2>/dev/null | tr '+/' '-_' | tr -d '=\n' || true)"
  fi
  if [ -z "${out}" ]; then
    out="$(od -An -tx1 -N "${n}" /dev/urandom | tr -d ' \n')"
  fi
  printf '%s' "${out}"
}

gen_secret() {
  # gen_secret <format> → value per the format registry in project.conf.
  # hex32=64 chars, hex16=32 chars, b64url24=32 chars.
  case "${1:-}" in
    hex32)   rand_bytes_hex 32 ;;
    hex16)   rand_bytes_hex 16 ;;
    b64url24) rand_b64url 24 ;;
    *) die "Unknown secret format: ${1}" ;;
  esac
}

validate_secret_value() {
  # validate_secret_value <name> <format> <value> — regex gate before use.
  local name="$1" format="$2" value="$3"
  case "${format}" in
    hex32)
      if [ "${#value}" -ne 64 ] || ! is_hex "${value}"; then
        die "${name} must be exactly 64 hex chars (got ${#value} chars)."
      fi
      ;;
    hex16)
      if [ "${#value}" -ne 32 ] || ! is_hex "${value}"; then
        die "${name} must be exactly 32 hex chars (got ${#value} chars)."
      fi
      ;;
    b64url24)
      printf '%s' "${value}" | grep -qE '^[A-Za-z0-9_-]{32}$' || die "${name} must be 32 base64url chars."
      ;;
    *) die "Unknown secret format: ${format}" ;;
  esac
}

secret_source_of() {
  # secret_source_of <name> → prints one of: env (non-empty in .env), none.
  # The "restored backup" case is handled by restoring the .env first, so a
  # present value is always authoritative. Values are never rotated here.
  if env_has "${1}"; then printf 'env'; else printf 'none'; fi
}

ensure_secret() {
  # ensure_secret <NAME>:<format> — write into .env only if no source exists.
  # Returns 0 when the value exists or was generated; 2 when generation is
  # forbidden (the caller decides what to ask the user).
  local name="${1%%:*}" format="${1##*:}" source value
  source="$(secret_source_of "${name}")"
  if [ "${source}" = "env" ]; then
    debug "${name} already set in .env — kept (never rotate a live secret)."
    return 0
  fi
  if [ "${name}" = "SETTINGS_ENCRYPTION_KEY" ] && [ "${2:-}" = "db-not-fresh" ]; then
    # The key encrypts stored settings and the admin credential: regenerating
    # it would silently destroy access to existing data.
    return 2
  fi
  value="$(gen_secret "${format}")"
  validate_secret_value "${name}" "${format}" "${value}"
  env_set "${name}" "${value}"
  mask_register "${value}"
  info "${name} generated."
  return 0
}

urlencode() {
  # urlencode <value> — pure; used to embed the DB password in DATABASE_URL.
  # The generated password alphabet is already URL-safe; this covers manual
  # passwords with the characters allowed by is_db_password.
  local v="$1" out="" ch i
  for ((i = 0; i < ${#v}; i++)); do
    ch="${v:i:1}"
    case "${ch}" in
      [a-zA-Z0-9.~_-]) out+="${ch}" ;;
      ' ') out+='+' ;;
      *) out+=$(printf '%%%02X' "'${ch}") ;;
    esac
  done
  printf '%s' "${out}"
}

db_fresh() {
  # db_fresh — 0 when the database is provably fresh (no tables in schema public).
  local url="${DATABASE_URL:-}"
  [ -n "${url}" ] || return 1
  local out
  if ! out="$(psql "${url}" -tAc \
    "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>/dev/null)"; then
    return 1
  fi
  [ "${out// /}" = "0" ]
}
