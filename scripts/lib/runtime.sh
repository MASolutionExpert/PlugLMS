# runtime.sh — Node.js 22 installation and per-process start lines.
# Phase 0: Prisma 7.10.1 requires Node >=22, so NodeSource 22.x (or a tarball
# mirror) is the runtime.
# shellcheck shell=bash

node_major() {
  # node_major → prints the major version of `node`, empty when absent.
  local bin="node"
  command -v "${bin}" >/dev/null 2>&1 || return 0
  "${bin}" -p 'process.versions.node.split(".")[0]' 2>/dev/null
}

node_bin() {
  # node_bin → absolute path of the node binary to use.
  printf '%s' "$(command -v node 2>/dev/null || printf /usr/bin/node)"
}

node_ok() {
  # node_ok — 0 when node exists and is >= NODE_VERSION.
  local major
  major="$(node_major)"
  [ -n "${major}" ] || return 1
  [ "${major}" -ge "${NODE_VERSION}" ]
}

install_node_tarball() {
  # install_node_tarball <base-url> — MIRROR_RUNTIME tarball mode: the mirror
  # must serve dist/v<ver>/node-v<ver>-linux-x64.tar.xz like nodejs.org/dist.
  local base="${1%/}" ver arch tarball
  ver="v$(apt-cache show nodejs 2>/dev/null | awk '/^Version:/{print $2; exit}')"
  [ -n "${ver}" ] || ver="v22.14.0"
  case "$(uname -m)" in
    x86_64) arch="x64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) die "Unsupported architecture: $(uname -m)" ;;
  esac
  tarball="node-${ver}-linux-${arch}.tar.xz"
  info "Downloading Node from the runtime mirror: ${base}/dist/${ver}/${tarball}"
  fetch_url "${base}/dist/${ver}/${tarball}" "/tmp/${tarball}"
  mkdir -p /usr/local/lib/nodejs
  tar -xJf "/tmp/${tarball}" -C /usr/local/lib/nodejs
  ln -sfn "/usr/local/lib/nodejs/node-${ver}-linux-${arch}/bin/node" /usr/local/bin/node
  ln -sfn "/usr/local/lib/nodejs/node-${ver}-linux-${arch}/bin/npm" /usr/local/bin/npm
  ln -sfn "/usr/local/lib/nodejs/node-${ver}-linux-${arch}/bin/npx" /usr/local/bin/npx
  rm -f "/tmp/${tarball}"
}

install_node() {
  # install_node — NodeSource deb repo by default; MIRROR_RUNTIME overrides.
  if node_ok; then
    info "Node $(node -v) is already >= ${NODE_VERSION}.x — kept."
    return 0
  fi
  if [ -n "${MIRROR_RUNTIME:-}" ]; then
    install_node_tarball "${MIRROR_RUNTIME}"
  else
    info "Installing Node.js ${NODE_VERSION}.x from NodeSource…"
    if [ "${DRY_RUN:-0}" = "1" ]; then
      printf '%b[dry-run]%b fetch %s | bash -\n' "${C_DIM}" "${C_RESET}" "${NODE_SOURCE_BASE}"
      return 0
    fi
    fetch_url "${NODE_SOURCE_BASE}" /tmp/pluglms-nodesource.sh
    bash /tmp/pluglms-nodesource.sh || die "NodeSource setup failed. Set MIRROR_RUNTIME (a nodejs.org/dist-compatible mirror) and re-run."
    rm -f /tmp/pluglms-nodesource.sh
    apt_update_once
    apt-get install -y nodejs || die "Installing the nodejs package failed."
  fi
  node_ok || die "Node was installed but node -p reports $(node -p 'process.versions.node' 2>/dev/null || echo nothing); expected >= ${NODE_VERSION}."
  info "Node $(node -v) ready."
}

process_entry() {
  # process_entry <index> → prints the fields of PROCESSES entry <index>
  # (1-based): NAME|COMMAND|WORKDIR|PORT.
  local idx="$1" n=0 entry
  # shellcheck disable=SC2086
  for entry in ${PROCESSES}; do
    n=$((n + 1))
    [ "${n}" = "${idx}" ] && { printf '%s' "${entry}"; return 0; }
  done
  return 1
}
