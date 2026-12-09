# nginx.sh — reverse proxy rendering and reload. HTTP first; TLS rewrites the
# same site later. Rendering is pure and unit-tested; writing guards dry-run.
# shellcheck shell=bash disable=SC2016,SC2034

render_nginx_site() {
  # render_nginx_site <port> <domain> [ssl-cert] [ssl-key] — pure stdout.
  local port="$1" domain="${2:-_}" cert="${3:-}" key="${4:-}" listen="80"
  if [ -n "${cert}" ] && [ -n "${key}" ]; then
    printf 'server {\n'
    printf '    listen 80;\n'
    printf '    server_name %s;\n' "${domain}"
    printf '    return 301 https://$host$request_uri;\n'
    printf '}\n\n'
    listen="443 ssl"
  fi
  printf 'server {\n'
  printf '    listen %s;\n' "${listen}"
  printf '    server_name %s;\n' "${domain}"
  if [ -n "${cert}" ] && [ -n "${key}" ]; then
    printf '    ssl_certificate %s;\n' "${cert}"
    printf '    ssl_certificate_key %s;\n' "${key}"
    printf '    ssl_protocols TLSv1.2 TLSv1.3;\n'
  fi
  printf '\n'
  printf '    client_max_body_size %s;\n' "${NGINX_MAX_BODY}"
  printf '\n'
  printf '    location / {\n'
  printf '        proxy_pass http://127.0.0.1:%s;\n' "${port}"
  printf '        proxy_http_version 1.1;\n'
  printf '        proxy_set_header Host $host;\n'
  printf '        proxy_set_header X-Real-IP $remote_addr;\n'
  printf '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n'
  printf '        proxy_set_header X-Forwarded-Proto $scheme;\n'
  printf '        proxy_set_header Upgrade $http_upgrade;\n'
  printf '        proxy_set_header Connection "upgrade";\n'
  printf '        proxy_read_timeout 300s;\n'
  printf '    }\n'
  printf '}\n'
}

nginx_write_site() {
  # nginx_write_site — render and install the site file + enable symlink.
  local content; content="$(render_nginx_site "$@")"
  if [ "${DRY_RUN:-0}" = "1" ]; then
    printf '%b[dry-run]%b write /etc/nginx/sites-available/%s.conf\n' "${C_DIM}" "${C_RESET}" "${NGINX_SITE_NAME}"
    return 0
  fi
  printf '%s\n' "${content}" > "/etc/nginx/sites-available/${NGINX_SITE_NAME}.conf"
  ln -sfn "/etc/nginx/sites-available/${NGINX_SITE_NAME}.conf" "/etc/nginx/sites-enabled/${NGINX_SITE_NAME}.conf"
  # Debian ships a default site on :80; ours must own the domain.
  if [ -e /etc/nginx/sites-enabled/default ]; then
    warn "Removing the nginx default site (it claims port 80)."
    rm -f /etc/nginx/sites-enabled/default
  fi
}

nginx_test() {
  # nginx_test — config syntax check before any reload.
  [ "${DRY_RUN:-0}" = "1" ] && return 0
  nginx -t || die "nginx -t failed — the previous config is still active; check the rendered site file."
}

nginx_reload() {
  # nginx_reload — reload only; a failed reload keeps the old config running.
  [ "${DRY_RUN:-0}" = "1" ] && return 0
  systemctl reload nginx || systemctl restart nginx || die "nginx reload failed."
}

nginx_remove_site() {
  # nginx_remove_site — uninstall-time cleanup.
  rm -f "/etc/nginx/sites-enabled/${NGINX_SITE_NAME}.conf" \
        "/etc/nginx/sites-available/${NGINX_SITE_NAME}.conf"
}
