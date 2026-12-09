# run_silent.sh — command wrapper: quiet on success, loud on failure.
# Depends on log.sh (sourced first by install.sh).
# shellcheck shell=bash

# Values registered here are replaced with **** before anything is logged.
MASK_VALUES=()
mask_register() {
  local value="$1"
  [ -n "${value}" ] || return 0
  MASK_VALUES+=("${value}")
}

mask_text() {
  # Pure: replace every registered secret in the given text with ****.
  local text="$1" secret
  for secret in "${MASK_VALUES[@]}"; do
    [ -n "${secret}" ] || continue
    text="${text//${secret}/****}"
  done
  printf '%s' "${text}"
}

run_silent() {
  # run_silent <label> <command...>
  # Output is hidden when the command succeeds; on failure it is printed and
  # logged, with every registered secret masked first. The exit status of the
  # command is preserved (regression: "rc=$?" inside the "if !" branch always
  # read 0, so a failed command returned success and callers never retried or
  # rolled back).
  local label="$1"; shift
  local out rc=0
  if [ "${DRY_RUN:-0}" = "1" ]; then
    printf '%b[dry-run]%b %s\n' "${C_DIM}" "${C_RESET}" "run_silent ${label}: $*"
    return 0
  fi
  out="$("$@" 2>&1)" || rc=$?
  if [ "${rc}" -ne 0 ]; then
    # The command line can carry secrets (env KEY=value prefixes); mask them
    # before printing (regression: the generated admin password was logged).
    fail "Command failed (${label}): $(mask_text "$*")"
    if [ -n "${out}" ]; then
      printf '%s\n' "$(mask_text "${out}")" | tail -40 >&2
      log_file "FAILED (${label}): $(mask_text "${out}" | tail -40 | tr '\n' ' ')"
    fi
    return "${rc}"
  fi
  [ -n "${out}" ] && log_file "OK (${label}): $(mask_text "${out}" | tail -5 | tr '\n' ' ')"
  return 0
}

run_logged() {
  # Run a command showing its output live, with secrets masked in the log.
  if [ "${DRY_RUN:-0}" = "1" ]; then
    printf '%b[dry-run]%b %s\n' "${C_DIM}" "${C_RESET}" "$*"
    return 0
  fi
  log_file "RUN: $*"
  "$@" 2>&1 | while IFS= read -r line; do
    printf '%s\n' "$(mask_text "${line}")"
    log_file "$(mask_text "${line}")"
  done
  return "${PIPESTATUS[0]}"
}

fetch_url() {
  # fetch_url <url> <dest-file> — one download helper with retries and timeout.
  # On failure it says which URL failed and what to do.
  local url="$1" dest="$2" attempt
  for attempt in 1 2 3; do
    if command -v curl >/dev/null 2>&1; then
      if curl -fsSL --connect-timeout 15 --max-time 120 -o "${dest}" "${url}"; then
        return 0
      fi
    elif command -v wget >/dev/null 2>&1; then
      if wget -q -T 15 -t 1 -O "${dest}" "${url}"; then
        return 0
      fi
    else
      die "Neither curl nor wget is available to download ${url}."
    fi
    sleep $((attempt * 3))
  done
  die "Download failed after 3 attempts: ${url}. If this host has restricted internet access, set a mirror (MIRROR_RUNTIME / MIRROR_APT_EXTRA / MIRROR_PKG) or place the artifact on the server and use offline mode."
}
