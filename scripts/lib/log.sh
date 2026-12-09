# log.sh — colored output, banner, timestamps, masking-aware logging.
# Sourced by scripts/install.sh; no side effects on source.
# shellcheck shell=bash disable=SC2034

if [ -z "${NO_COLOR:-}" ] && [ -t 2 ]; then
  C_RESET='\033[0m'; C_BOLD='\033[1m'; C_GREEN='\033[32m'; C_YELLOW='\033[33m'
  C_RED='\033[31m'; C_BLUE='\033[34m'; C_DIM='\033[2m'
else
  C_RESET=''; C_BOLD=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_BLUE=''; C_DIM=''
fi

# Where the installer log lives (overridable by the entrypoint before sourcing).
INSTALL_LOG="${INSTALL_LOG:-/opt/pluglms/logs/install.log}"

log_file() {
  # Append a line to the installer log without leaking anything masked by the
  # caller (masking itself happens in run_silent/secrets).
  local line="$1"
  if [ -w "$(dirname "${INSTALL_LOG}")" ] 2>/dev/null || mkdir -p "$(dirname "${INSTALL_LOG}")" 2>/dev/null; then
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "${line}" >> "${INSTALL_LOG}" 2>/dev/null || true
  fi
}

info()  { printf '%b[+]%b %s\n'    "${C_GREEN}" "${C_RESET}" "$*"; log_file "INFO: $*"; }
warn()  { printf '%b[!]%b %s\n'    "${C_YELLOW}" "${C_RESET}" "$*"; log_file "WARN: $*"; }
fail()  { printf '%b[x]%b %s\n'    "${C_RED}" "${C_RESET}" "$*" >&2; log_file "FAIL: $*"; }
debug() { printf '%b    %b%s\n'    "${C_DIM}" "${C_RESET}" "$*"; log_file "DEBUG: $*"; }

die() {
  # Print the message, point at the log, exit non-zero. Used for expected
  # failures only; unexpected crashes surface through the ERR trap.
  fail "$*"
  if [ -f "${INSTALL_LOG}" ]; then
    printf '    See the log: %s\n' "${INSTALL_LOG}" >&2
  fi
  exit 1
}

banner() {
  local title="$1"
  printf '%b\n' "${C_BOLD}${C_BLUE}"
  printf '=============================================================\n'
  printf '  %s\n' "${title}"
  printf '=============================================================%b\n' "${C_RESET}"
}

success_frame() {
  # Final summary frame: title + indented lines.
  local title="$1"; shift
  printf '%b\n' "${C_BOLD}${C_GREEN}"
  printf '-------------------------------------------------------------\n'
  printf '  %s\n' "${title}"
  printf '-------------------------------------------------------------\n'
  local line
  for line in "$@"; do
    printf '  %s\n' "${line}"
  done
  printf '-------------------------------------------------------------%b\n' "${C_RESET}"
}

step() {
  # Section header for a long flow.
  printf '\n%b== %s ==%b\n' "${C_BOLD}" "$*" "${C_RESET}"
  log_file "STEP: $*"
}
