# packages.sh — distro check and apt installs (missing packages only).
# Depends on log.sh, prompts.sh.
# shellcheck shell=bash disable=SC2034

# Debian 12 and Ubuntu 22.04 / 24.04 are the supported targets (Phase 0).
detect_distro() {
  # detect_distro → sets DISTRO_ID and DISTRO_VERSION, 0 when supported.
  local id="" version=""
  [ -r /etc/os-release ] || { REPLY_HINT="/etc/os-release not found"; return 1; }
  # shellcheck disable=SC1091
  id="$(. /etc/os-release && printf '%s' "${ID}")"
  # shellcheck disable=SC1091
  version="$(. /etc/os-release && printf '%s' "${VERSION_ID}")"
  DISTRO_ID="${id}"; DISTRO_VERSION="${version}"
  case "${id}:${version}" in
    debian:12|ubuntu:22.04|ubuntu:24.04) return 0 ;;
    *) return 1 ;;
  esac
}

apt_updated=0
apt_update_once() {
  # apt_update_once — run apt-get update at most once per installer run.
  [ "${apt_updated}" = "1" ] && return 0
  info "Refreshing the apt index (once)…"
  if [ "${DRY_RUN:-0}" = "1" ]; then printf '%b[dry-run]%b apt-get update\n' "${C_DIM}" "${C_RESET}"; return 0; fi
  DEBIAN_FRONTEND=noninteractive apt-get update -y || die "apt-get update failed. If apt mirrors are unreachable, set MIRROR_APT_EXTRA (a mirror URL) and re-run."
  apt_updated=1
}

pkg_installed() {
  # pkg_installed <name> — 0 when dpkg knows the package.
  dpkg -s "$1" >/dev/null 2>&1
}

apt_install_missing() {
  # apt_install_missing <pkg...> — installs only what dpkg -s reports missing.
  local missing=() p
  for p in "$@"; do
    if pkg_installed "${p}"; then
      debug "${p} already installed."
    else
      missing+=("${p}")
    fi
  done
  [ "${#missing[@]}" -gt 0 ] || { info "All required packages are already installed."; return 0; }
  apt_update_once
  info "Installing: ${missing[*]}"
  export DEBIAN_FRONTEND=noninteractive
  if [ -n "${MIRROR_APT_EXTRA:-}" ]; then
    # MIRROR_APT_EXTRA: an extra apt mirror line added for this run only.
    printf '%s\n' "${MIRROR_APT_EXTRA}" > /etc/apt/sources.list.d/pluglms-mirror.list
  fi
  if [ "${DRY_RUN:-0}" = "1" ]; then
    printf '%b[dry-run]%b apt-get install -y %s\n' "${C_DIM}" "${C_RESET}" "${missing[*]}"
    rm -f /etc/apt/sources.list.d/pluglms-mirror.list 2>/dev/null || true
    return 0
  fi
  apt-get install -y "${missing[@]}" || die "apt-get install failed for: ${missing[*]}"
  [ -z "${MIRROR_APT_EXTRA:-}" ] || rm -f /etc/apt/sources.list.d/pluglms-mirror.list
  return 0
}

port_free() {
  # port_free <port> — 0 when nothing listens on it.
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ! ss -ltnH "sport = :${port}" 2>/dev/null | grep -q .
  else
    ! (exec 3<>"/dev/tcp/127.0.0.1/${port}") 2>/dev/null
  fi
}

first_free_port() {
  # first_free_port <start> — first free port above <start> (≤ 100 tries);
  # echoes <start> back when the whole range is busy, so the caller keeps its
  # default and the user decides.
  local start="$1" i p
  for i in $(seq 1 100); do
    p=$((start + i))
    [ "${p}" -le 65535 ] || break
    if port_free "${p}"; then printf '%s\n' "${p}"; return 0; fi
  done
  printf '%s\n' "${start}"
}
