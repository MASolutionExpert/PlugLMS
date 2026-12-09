# tls.sh — TLS modes: letsencrypt | own | selfsigned | http.
# HTTP-first: the site is always written plain first, so certbot --nginx has a
# valid vhost to upgrade; then the mode rewrites it.
# shellcheck shell=bash disable=SC2034

tls_ask_mode() {
  # tls_ask_mode → sets TLS_MODE.
  if [ -n "${TLS_MODE:-}" ]; then return 0; fi
  if ask_yes_no "Do you have a domain name pointed at this server?" y PLUGLMS_HAS_DOMAIN; then
    ask "TLS_MODE" "TLS mode (letsencrypt = free auto cert, own = your files, selfsigned = private IP, http = plain)" "letsencrypt" is_tls_mode
  else
    if ask_yes_no "Is this server on a private network (no public DNS)?" y PLUGLMS_IS_PRIVATE; then
      TLS_MODE="selfsigned"
    else
      ask "TLS_MODE" "TLS mode for a public IP without DNS (selfsigned|http)" "selfsigned" is_tls_mode
    fi
  fi
  [ "${TLS_MODE}" = "own" ] && confirm_danger "Continue with manually supplied certificate files?"
  return 0
}

tls_letsencrypt() {
  # tls_letsencrypt <domain-list> — certbot nginx plugin, auto-renew via timer.
  local domains="$1" dargs="" d
  # shellcheck disable=SC2086
  for d in ${domains//,/ }; do dargs+=" -d ${d}"; done
  local email=""
  # install.sh asks this question first; only ask when it was not answered.
  [ -n "${TLS_EMAIL:-}" ] || ask "TLS_EMAIL" "Email for Let's Encrypt expiry notices (empty = none)" "-" is_email
  email="${TLS_EMAIL:-}"
  info "Requesting a Let's Encrypt certificate for:${dargs}"
  local email_flag="--register-unsafely-without-email"
  local email_args=("--register-unsafely-without-email")
  if [ -n "${email}" ]; then
    email_flag="-m ${email}"
    email_args=("-m" "${email}")
  fi
  if [ "${DRY_RUN:-0}" = "1" ]; then
    printf '%b[dry-run]%b certbot --nginx%b %s --agree-tos --redirect --non-interactive\n' \
      "${C_DIM}" "${C_RESET}" "${dargs}" "${email_flag}"
    return 0
  fi
  # Intentional word splitting: dargs is a list of -d <domain> pairs.
  # shellcheck disable=SC2086
  certbot --nginx ${dargs} "${email_args[@]}" --agree-tos --redirect --non-interactive \
    || die "certbot failed. Check that the domain's DNS A record points at this server and that port 80 is reachable from the internet; then re-run 'pluglms-deploy' → option 3 (Restart) or re-run the installer."
  tls_check_timer
}

tls_own() {
  # tls_own — user-supplied cert/key; validated and activated.
  local cert="" key=""
  ask "TLS_CERT_PATH" "Path to the fullchain certificate (.pem/.crt)" "-" is_path
  ask "TLS_KEY_PATH" "Path to the private key (.key)" "-" is_path
  cert="${TLS_CERT_PATH}"; key="${TLS_KEY_PATH}"
  [ -r "${cert}" ] || die "Cannot read ${cert}"
  [ -r "${key}" ] || die "Cannot read ${key}"
  openssl x509 -in "${cert}" -noout >/dev/null 2>&1 || die "${cert} is not a valid certificate."
  info "Certificate files accepted."
  TLS_CERT="${cert}"; TLS_KEY="${key}"
}

tls_selfsigned() {
  # tls_selfsigned — generate a self-signed cert; the browser will warn.
  mkdir -p "${CERT_DIR}"
  if [ -f "${CERT_DIR}/pluglms.crt" ] && [ -f "${CERT_DIR}/pluglms.key" ]; then
    info "Reusing the existing self-signed certificate in ${CERT_DIR}."
  else
    info "Generating a self-signed certificate in ${CERT_DIR}…"
    openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \
      -keyout "${CERT_DIR}/pluglms.key" -out "${CERT_DIR}/pluglms.crt" \
      -subj "/CN=${PUBLIC_HOST:-pluglms.local}" \
      -addext "subjectAltName=DNS:${PUBLIC_HOST:-pluglms.local},IP:$(detect_public_ip)" \
      || die "Generating the self-signed certificate failed."
    chmod 600 "${CERT_DIR}/pluglms.key"
  fi
  TLS_CERT="${CERT_DIR}/pluglms.crt"; TLS_KEY="${CERT_DIR}/pluglms.key"
}

tls_check_timer() {
  # tls_check_timer — confirm the renewal timer exists (certbot installs one).
  if systemctl list-timers 2>/dev/null | grep -q certbot; then
    info "Let's Encrypt renewal timer is active (certbot.timer)."
  else
    warn "No certbot renewal timer found. Run 'systemctl list-timers' — certificates may expire in ~90 days."
  fi
}

tls_activate() {
  # tls_activate <domains> — apply the chosen mode to the nginx site.
  local domains="$1" port; port="$(process_entry 1 | cut -d'|' -f4)"
  case "${TLS_MODE}" in
    letsencrypt) tls_letsencrypt "${domains}" ;;
    own)
      tls_own
      nginx_write_site "${port}" "$(first_domain "${domains}")" "${TLS_CERT}" "${TLS_KEY}"
      nginx_test; nginx_reload
      ;;
    selfsigned)
      tls_selfsigned
      nginx_write_site "${port}" "${PUBLIC_HOST:-_}" "${TLS_CERT}" "${TLS_KEY}"
      nginx_test; nginx_reload
      ;;
    http|"") info "TLS skipped — the app is served over plain HTTP." ;;
  esac
}

detect_public_ip() {
  # detect_public_ip — best effort, for self-signed SANs and the summary.
  local ip=""
  ip="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  [ -n "${ip}" ] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  printf '%s' "${ip}"
}

first_domain() {
  # first_domain <list> → first entry (pure-ish; used for server_name).
  local d
  # shellcheck disable=SC2086
  for d in ${1//,/ }; do printf '%s' "${d}"; return; done
}

is_email() {
  # is_email <value> — empty is valid: the email is optional (cert notices).
  local e="${1:-}"
  REPLY_HINT=""
  [ -n "${e}" ] || return 0
  if ! printf '%s' "${e}" | grep -qE '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'; then
    REPLY_HINT="expected a name like admin@example.com, or press Enter to skip"
    return 1
  fi
  return 0
}
