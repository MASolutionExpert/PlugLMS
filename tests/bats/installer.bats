# Unit tests for the pure functions of the PlugLMS host installer.
# Run: bats tests/bats

setup() {
  LIB="${BATS_TEST_DIRNAME}/../../scripts/lib"
  # shellcheck source=scripts/lib/log.sh
  source "${LIB}/log.sh"
  # shellcheck source=scripts/lib/run_silent.sh
  source "${LIB}/run_silent.sh"
  # shellcheck source=scripts/lib/validation.sh
  source "${LIB}/validation.sh"
  # shellcheck source=scripts/lib/env.sh
  source "${LIB}/env.sh"
  # shellcheck source=scripts/lib/secrets.sh
  source "${LIB}/secrets.sh"
  # shellcheck source=scripts/lib/nginx.sh
  source "${LIB}/nginx.sh"
  # shellcheck source=scripts/lib/systemd.sh
  source "${LIB}/systemd.sh"
  # shellcheck source=scripts/lib/db.sh
  source "${LIB}/db.sh"
  # shellcheck source=scripts/lib/update.sh
  source "${LIB}/update.sh"
  TEST_ENV="$(mktemp)"
  NGINX_MAX_BODY="25m"
  HEALTH_PATH="/api/health"
  APP_NAME="pluglms"
  ENV_FILE="${TEST_ENV}"
  BACKUP_KEEP=5
}

teardown() { rm -f "${TEST_ENV}"; }

# ── Version handling ──────────────────────────────────────────────────────────
@test "compare_versions: older < newer" {
  [ "$(compare_versions 1.2.3 1.2.10)" = "-1" ]
}
@test "compare_versions: equal" {
  [ "$(compare_versions 0.2.0-alpha.23 0.2.0-alpha.23)" = "0" ]
}
@test "compare_versions: newer > older" {
  [ "$(compare_versions 1.2.10 1.2.3)" = "1" ]
}
@test "compare_versions: strips the v prefix" {
  [ "$(compare_versions v1.2.3 1.2.3)" = "0" ]
}
@test "version_newer: true and false" {
  version_newer 1.2.3 1.2.4
  ! version_newer 1.2.4 1.2.3
}
@test "version_strip_v" {
  [ "$(version_strip_v v1.2.3)" = "1.2.3" ]
}

# ── Input validation ──────────────────────────────────────────────────────────
@test "is_domain accepts a normal domain" {
  is_domain "lms.example.com"
}
@test "is_domain rejects junk" {
  ! is_domain "-bad.example.com"
  ! is_domain "no dots"
  ! is_domain ""
}
@test "is_domain_list accepts comma-separated domains" {
  is_domain_list "a.example.com, b.example.com"
  ! is_domain_list "a.example.com, bad_domain"
}
@test "is_port accepts 1-65535 only" {
  is_port 8080
  ! is_port 0
  ! is_port 65536
  ! is_port abc
}
@test "is_ip accepts dotted quads only" {
  is_ip 192.168.1.10
  ! is_ip 256.1.1.1
  ! is_ip 1.2.3
}
@test "is_identifier: lowercase pg names" {
  is_identifier pluglms
  is_identifier _db2
  ! is_identifier 2bad
  ! is_identifier "Bad-Name"
}
@test "is_db_password: length and charset" {
  is_db_password "Str0ng-Pass.1"
  ! is_db_password "short"
  ! is_db_password "has space inside!"
}
@test "is_tls_mode whitelist" {
  is_tls_mode letsencrypt
  is_tls_mode own
  is_tls_mode selfsigned
  is_tls_mode http
  ! is_tls_mode acme
}
@test "is_version accepts semver and prerelease" {
  is_version 1.2.3
  is_version v0.2.0-alpha.23
  ! is_version 1.2
}
@test "is_hex_len" {
  is_hex_len "0123abcd" 8
  ! is_hex_len "xyz" 3
  ! is_hex_len "abc" 8
}

# ── .env read/write ───────────────────────────────────────────────────────────
@test "env_set then env_get round-trips" {
  run env_set FOO "bar baz"
  [ "$(env_get FOO "${TEST_ENV}")" = "bar baz" ]
}
@test "env_set escapes single quotes safely" {
  run env_set ODD "it's a 'test'"
  [ "$(env_get ODD "${TEST_ENV}")" = "it's a 'test'" ]
}
@test "env_set is idempotent (no duplicate keys)" {
  env_set K one "${TEST_ENV}"
  env_set K two "${TEST_ENV}"
  [ "$(grep -c '^K=' "${TEST_ENV}")" -eq 1 ]
  [ "$(env_get K "${TEST_ENV}")" = "two" ]
}
@test "env_set refuses empty values" {
  run env_set EMPTY ""
  [ "$status" -ne 0 ]
  ! grep -q '^EMPTY=' "${TEST_ENV}"
}
@test "env file is written with mode 0600" {
  env_set SEC topsecret "${TEST_ENV}"
  [ "$(stat -c '%a' "${TEST_ENV}")" = "600" ]
}
@test "env_has detects presence" {
  env_set PRESENT yes "${TEST_ENV}"
  env_has PRESENT "${TEST_ENV}"
  ! env_has ABSENT "${TEST_ENV}"
}

# ── Secrets ───────────────────────────────────────────────────────────────────
@test "gen_secret hex32: 64 hex chars" {
  v="$(gen_secret hex32)"
  [ "${#v}" -eq 64 ]
  is_hex "${v}"
}
@test "gen_secret hex16: 32 hex chars" {
  v="$(gen_secret hex16)"
  [ "${#v}" -eq 32 ]
  is_hex "${v}"
}
@test "gen_secret b64url24: 32 url-safe chars" {
  v="$(gen_secret b64url24)"
  [ "${#v}" -eq 32 ]
  printf '%s' "${v}" | grep -qE '^[A-Za-z0-9_-]{32}$'
}
@test "gen_secret is random" {
  [ "$(gen_secret hex16)" != "$(gen_secret hex16)" ]
}
@test "validate_secret_value rejects a wrong format" {
  run validate_secret_value JWT_ACCESS_SECRET hex32 "tooshort"
  [ "$status" -ne 0 ]
}
@test "validate_secret_value accepts a correct format" {
  validate_secret_value OTP_PEPPER hex16 "$(gen_secret hex16)"
}
@test "urlencode escapes special characters" {
  [ "$(urlencode "p@ss w/rd+1")" = "p%40ss+w%2Frd%2B1" ]
}

# ── DATABASE_URL + SQL escaping ───────────────────────────────────────────────
@test "build_database_url percent-encodes the password" {
  url="$(build_database_url 127.0.0.1 5432 pluglms pluglms 'p@ss w rd')"
  [ "${url}" = "postgresql://pluglms:p%40ss+w+rd@127.0.0.1:5432/pluglms?schema=public" ]
}
@test "sql_quote_lit doubles single quotes" {
  [ "$(sql_quote_lit "o'brien")" = "'o''brien'" ]
}
@test "sql_quote_ident doubles double quotes" {
  [ "$(sql_quote_ident 'we"ird')" = '"we""ird"' ]
}

# ── nginx rendering ───────────────────────────────────────────────────────────
@test "render_nginx_site: plain HTTP proxies to the app port" {
  out="$(render_nginx_site 8080 lms.example.com)"
  printf '%s\n' "${out}" | grep -q 'listen 80;'
  printf '%s\n' "${out}" | grep -q 'proxy_pass http://127.0.0.1:8080;'
  printf '%s\n' "${out}" | grep -q 'server_name lms.example.com;'
  printf '%s\n' "${out}" | grep -q 'client_max_body_size 25m;'
  ! printf '%s\n' "${out}" | grep -q 'ssl_certificate'
}
@test "render_nginx_site: TLS variant listens on 443 and redirects 80" {
  out="$(render_nginx_site 8080 lms.example.com /etc/ssl/a.crt /etc/ssl/a.key)"
  printf '%s\n' "${out}" | grep -q 'listen 443 ssl;'
  printf '%s\n' "${out}" | grep -q 'ssl_certificate /etc/ssl/a.crt;'
  printf '%s\n' "${out}" | grep -q 'return 301 https://'
  printf '%s\n' "${out}" | grep -q 'ssl_protocols TLSv1.2 TLSv1.3;'
}

# ── systemd unit rendering ────────────────────────────────────────────────────
@test "render_pluglms_unit: user, workdir, env file, hardening" {
  out="$(render_pluglms_unit pluglms /opt/pluglms "/usr/bin/node next start" "PlugLMS")"
  printf '%s\n' "${out}" | grep -q '^User=pluglms$'
  printf '%s\n' "${out}" | grep -q '^WorkingDirectory=/opt/pluglms$'
  printf '%s\n' "${out}" | grep -q "^EnvironmentFile=${TEST_ENV}$"
  printf '%s\n' "${out}" | grep -q '^ExecStart=/usr/bin/node next start$'
  printf '%s\n' "${out}" | grep -q '^Restart=on-failure$'
  printf '%s\n' "${out}" | grep -q '^NoNewPrivileges=true$'
  printf '%s\n' "${out}" | grep -q '^ProtectSystem=full$'
}

# ── update helpers ────────────────────────────────────────────────────────────
@test "installed_version reads package.json" {
  T="$(mktemp -d)"
  printf '{"name":"x","version":"0.2.0-alpha.23"}' > "${T}/package.json"
  [ "$(installed_version "${T}")" = "0.2.0-alpha.23" ]
  rm -rf "${T}"
}
@test "mask_text hides registered secrets" {
  mask_register "s3cr3t-value"
  out="$(mask_text "url?s=s3cr3t-value end")"
  [ "${out}" = "url?s=**** end" ]
}
@test "mask_register ignores empty values" {
  mask_register ""
  [ "$(mask_text "plain")" = "plain" ]
}
@test "run_silent preserves the command's failure status" {
  # Regression: rc=$? inside the "if !" branch always read 0, so a failed
  # command returned success and callers (clone retries, update rollback)
  # never saw the failure.
  source "${LIB}/log.sh"
  source "${LIB}/run_silent.sh"
  INSTALL_LOG="$(mktemp)"
  run run_silent "failing step" false
  [ "$status" -eq 1 ]
  [[ "${output}" == *"Command failed (failing step)"* ]]
  run run_silent "ok step" true
  [ "$status" -eq 0 ]
  rm -f "${INSTALL_LOG}"
}

# ── project.conf and script loading (regressions: BASH_SOURCE pipe crash) ─────
@test "project.conf defines every variable the installer needs" {
  PROJECT_CONF="${BATS_TEST_DIRNAME}/../../scripts/project.conf"
  [ -f "${PROJECT_CONF}" ]
  run bash -c "set -u; source '${PROJECT_CONF}'
    for v in APP_NAME APP_DISPLAY_NAME SERVICE_USER INSTALL_DIR ENV_FILE LOG_DIR DATA_DIR \
             BACKUP_DIR BACKUP_KEEP GLOBAL_COMMAND CERT_DIR NGINX_SITE_NAME REPO_URL REPO_RAW_BASE \
             ENV_TEMPLATE APP_PORT NODE_VERSION NODE_SOURCE_BASE PROCESSES BUILD_COMMANDS \
             MIGRATE_COMMAND SEED_COMMAND SECRETS DB_HOST DB_PORT DB_NAME DB_USER \
             HEALTH_PATH HEALTH_TIMEOUT NGINX_MAX_BODY; do
      [ -n \"\${!v:-}\" ] || { echo \"missing: \$v\" >&2; exit 1; }
    done"
  [ "$status" -eq 0 ]
}

@test "piped run (curl … | bash) loads everything and stops at the root check" {
  # Non-root only (like the CI runner): as root the dry-run install would continue.
  SCRIPTS_DIR="$(cd "${BATS_TEST_DIRNAME}/../../scripts" && pwd)"
  run env PLUGLMS_SCRIPTS_BASE="${SCRIPTS_DIR}" \
    bash -c "cat '${SCRIPTS_DIR}/install.sh' | bash -s -- --dry-run"
  [ "$status" -ne 0 ]
  [[ "${output}" == *"Run as root"* ]]
  [[ "${output}" != *"unbound variable"* ]]
  [[ "${output}" != *"BASH_SOURCE"* ]]
}

@test "a standalone copy (like /usr/local/bin/pluglms-deploy) finds the installed tree" {
  SCRIPTS_DIR="$(cd "${BATS_TEST_DIRNAME}/../../scripts" && pwd)"
  T="$(mktemp -d)"
  cp "${SCRIPTS_DIR}/install.sh" "${T}/pluglms-deploy"
  run env PLUGLMS_INSTALL_DIR="$(cd "${BATS_TEST_DIRNAME}/../.." && pwd)" \
    bash "${T}/pluglms-deploy" --dry-run
  rm -rf "${T}"
  [ "$status" -ne 0 ]
  [[ "${output}" == *"Run as root"* ]]
  [[ "${output}" != *"unbound variable"* ]]
}

@test "piped bootstrap asks for <raw-base>/scripts/<rel> (repo layout)" {
  # Regression: the bootstrap fetched <raw-base>/project.conf, which is 404 —
  # the file lives at scripts/project.conf. A fake curl serves the repo
  # checkout by URL path, so this stays offline and catches the wrong layout.
  SCRIPTS_DIR="$(cd "${BATS_TEST_DIRNAME}/../../scripts" && pwd)"
  REPO="$(cd "${BATS_TEST_DIRNAME}/../.." && pwd)"
  T="$(mktemp -d)"
  mkdir "${T}/bin"
  cat > "${T}/bin/curl" <<'FAKE'
#!/usr/bin/env bash
# Test fake: logs every URL, serves files from $FAKE_CURL_REPO by URL path.
dest=""; prev=""
for a in "$@"; do
  [ "${prev}" = "-o" ] && dest="${a}"
  prev="${a}"
done
url="${*: -1}"
echo "${url}" >> "${FAKE_CURL_LOG}"
rel="${url#*PlugLMS/main/}"
[ "${rel}" = "${url}" ] && exit 22
src="${FAKE_CURL_REPO}/${rel}"
[ -f "${src}" ] || exit 22
mkdir -p "$(dirname "${dest}")"
cp "${src}" "${dest}"
FAKE
  chmod +x "${T}/bin/curl"
  run env PATH="${T}/bin:${PATH}" FAKE_CURL_LOG="${T}/urls.log" FAKE_CURL_REPO="${REPO}" \
    bash -c "cat '${SCRIPTS_DIR}/install.sh' | bash -s -- --dry-run"
  [ "$status" -ne 0 ]
  [[ "${output}" == *"Run as root"* ]]
  [[ "${output}" != *"Cannot download"* ]]
  grep -q "/main/scripts/project.conf" "${T}/urls.log"
  grep -q "/main/scripts/lib/log.sh" "${T}/urls.log"
  rm -rf "${T}"
}

@test "is_email: valid address or empty (optional), rejects junk" {
  source "${LIB}/tls.sh"
  # Regression: with the '-' (none) default the question used to reject every
  # answer except a real email — a dead end when the user wants no email.
  is_email "admin@example.com"
  is_email ""
  ! is_email "not-an-email"
  ! is_email "a@b"
  [ -n "${REPLY_HINT}" ]
}

@test "ask: a '-' default is optional — empty/none answers stay empty" {
  source "${LIB}/prompts.sh"
  source "${LIB}/tls.sh"   # is_email
  TLS_EMAIL=""
  ask "TLS_EMAIL" "Email for certificate notices (empty = none)" "-" is_email
  [ -z "${TLS_EMAIL}" ]
}

@test "ask: a '-' default normalizes '-' and 'none' to empty" {
  source "${LIB}/prompts.sh"
  source "${LIB}/tls.sh"   # is_email
  # The '-' sentinel normalization also applies to the default answer in
  # non-interactive mode (bats has no TTY, so ask takes the default).
  TLS_EMAIL="-"
  ask "TLS_EMAIL" "Email" "-" is_email
  [ -z "${TLS_EMAIL}" ]
}

@test "tls_letsencrypt dry-run: no email uses --register-unsafely-without-email" {
  source "${LIB}/log.sh"
  source "${LIB}/tls.sh"
  DRY_RUN=1
  TLS_EMAIL=""
  run tls_letsencrypt "lms.example.com"
  [ "$status" -eq 0 ]
  [[ "${output}" == *"--register-unsafely-without-email"* ]]
}

@test "tls_letsencrypt dry-run: an email is passed with -m, asked only once" {
  source "${LIB}/log.sh"
  source "${LIB}/tls.sh"
  DRY_RUN=1
  TLS_EMAIL="admin@example.com"
  run tls_letsencrypt "lms.example.com"
  [ "$status" -eq 0 ]
  [[ "${output}" == *"-m admin@example.com"* ]]
  [[ "${output}" != *"expiry notices"* ]]   # no re-prompt when already answered
}

@test "first_free_port returns the first free port above a busy start" {
  source "${LIB}/packages.sh"
  port_free() { [ "$1" -ge 46003 ]; }   # 46001 and 46002 busy
  [ "$(first_free_port 46000)" = "46003" ]
  port_free() { return 1; }            # nothing free in range
  [ "$(first_free_port 46000)" = "46000" ]
}

@test "latest_remote_tag reads REPO_URL, not 'origin' (no repo yet), and never crashes" {
  # Regression: at install time INSTALL_DIR is not a git repo, so
  # "git ls-remote origin" failed with exit 128 and killed the install.
  source "${LIB}/update.sh"
  REPO_URL="https://git.invalid.example/owner/repo"
  git() { echo "fatal: whatever" >&2; return 128; }
  run latest_remote_tag
  [ "$status" -eq 0 ]
  [[ "${output}" == *"git ls-remote failed"* ]]
  [[ "${output}" != *"v1."* ]]
  git() { printf 'refs/tags/v1.0.0\nrefs/tags/v1.2.0\nrefs/tags/v1.10.0\n'; }
  [ "$(latest_remote_tag)" = "v1.10.0" ]
}

@test "install_clone_source populates a NON-EMPTY INSTALL_DIR and keeps logs/ + data/" {
  # Regression: "git clone <url> ${INSTALL_DIR}" always failed with
  # "fatal: destination path … already exists and is not an empty directory"
  # because logs/ and data/ live inside INSTALL_DIR before the clone. The fix
  # is git init + fetch + checkout; clean must never delete data/ or logs/.
  INSTALL_LOG="$(mktemp)"
  R="$(mktemp -d)"
  git init -q --bare "${R}/remote.git"
  W="${R}/work"
  git init -q -b main "${W}"
  ( cd "${W}" \
    && printf '{"name":"x","version":"9.9.9"}' > package.json \
    && git add package.json \
    && git -c user.email=t@t -c user.name=t commit -qm t \
    && git tag v9.9.9 \
    && git push -q "${R}/remote.git" main --tags )
  INSTALL_DIR="$(mktemp -d)"
  mkdir "${INSTALL_DIR}/logs" "${INSTALL_DIR}/data"
  echo old > "${INSTALL_DIR}/logs/install.log"
  echo keep > "${INSTALL_DIR}/data/keep.txt"
  REPO_URL="${R}/remote.git"
  CLONE_RETRY_PAUSE=0
  run install_clone_source "v9.9.9"
  [ "$status" -eq 0 ]
  [ -f "${INSTALL_DIR}/package.json" ]
  [ -d "${INSTALL_DIR}/.git" ]                       # kept for later updates
  [ "$(cat "${INSTALL_DIR}/logs/install.log")" = "old" ]  # log untouched
  [ -f "${INSTALL_DIR}/data/keep.txt" ]              # data untouched
  rm -rf "${R}" "${INSTALL_DIR}" "${INSTALL_LOG}"
}

@test "install_clone_source retries a failing fetch 3 times, then fails with the reason" {
  INSTALL_LOG="$(mktemp)"
  INSTALL_DIR="$(mktemp -d)"
  REPO_URL="https://git.invalid.example/owner/repo"
  CLONE_RETRY_PAUSE=0
  # run() executes in a subshell, so the stub records fetch calls in a file.
  CALLS="$(mktemp)"
  git() {
    local a
    for a in "$@"; do
      if [ "${a}" = "fetch" ]; then
        echo fetch >> "${CALLS}"
        if [ "$(wc -l < "${CALLS}")" -gt "${GIT_FETCH_FAIL_TIMES}" ]; then return 0; fi
        echo "fatal: simulated network failure" >&2
        return 1
      fi
    done
    return 0
  }
  GIT_FETCH_FAIL_TIMES=2   # two failures, third fetch succeeds
  run install_clone_source "v1.2.3"
  [ "$status" -eq 0 ]
  [ "$(grep -c fetch "${CALLS}")" -eq 3 ]
  : > "${CALLS}"
  GIT_FETCH_FAIL_TIMES=99  # fetch never succeeds
  run install_clone_source "v1.2.3"
  [ "$status" -ne 0 ]
  [ "$(grep -c fetch "${CALLS}")" -eq 3 ]
  [[ "${output}" == *"after 3 attempts"* ]]
  rm -rf "${INSTALL_DIR}" "${CALLS}" "${INSTALL_LOG}"
}

# ── psql_admin ────────────────────────────────────────────────────────────
@test "psql_admin calls sudo -u postgres psql directly (no undefined helper)" {
  # Regression: db.sh called a non-existent "run_as_root" helper, so every
  # psql_admin call died with "run_as_root: command not found".
  local stub
  stub="$(mktemp -d)"
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*"\n' > "${stub}/sudo"
  chmod +x "${stub}/sudo"
  PATH="${stub}:${PATH}" run psql_admin "SELECT 1;"
  rm -rf "${stub}"
  [ "${status}" -eq 0 ]
  [[ "${output}" == *"-u postgres psql"* ]]
  [[ "${output}" == *"SELECT 1;"* ]]
  [[ "${output}" != *"run_as_root"* ]]
}

# ── db_seed env export (regression: plain node never loads .env) ──────────────
@test "db_seed exports the .env values the plain-node seed needs" {
  # Regression: prisma/seed.js is run with plain node and reads DATABASE_URL,
  # the admin username and the encrypted password from the environment; the
  # installer never loaded .env, so the seed always failed with
  # "DATABASE_URL is not set".
  cat > "${TEST_ENV}" <<'EOF'
DATABASE_URL='postgresql://u:p%40ss@127.0.0.1:5432/pluglms?schema=public'
SUPER_ADMIN_USERNAME='superadmin'
SUPER_ADMIN_PASSWORD_ENCRYPTED='iv:tag:payload'
SETTINGS_ENCRYPTION_KEY='0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
EOF
  INSTALL_DIR="$(mktemp -d)"
  SEED_COMMAND="node prisma/seed.js"
  MIGRATE_COMMAND="npx prisma migrate deploy"
  # db_seed runs the command inside a subshell, so the stub writes the child
  # environment to a file instead of a variable (variables set in a subshell
  # are lost when the subshell exits).
  capfile="$(mktemp)"
  run_silent() { # stub: capture the environment the command would run with
    shift
    env > "${capfile}"
    printf 'seeded\n'
  }
  run db_seed
  rm -rf "${INSTALL_DIR}"
  [ "${status}" -eq 0 ]
  grep -Fq "DATABASE_URL=postgresql://u:p%40ss@127.0.0.1:5432/pluglms?schema=public" "${capfile}"
  grep -Fq "SUPER_ADMIN_USERNAME=superadmin" "${capfile}"
  grep -Fq "SUPER_ADMIN_PASSWORD_ENCRYPTED=iv:tag:payload" "${capfile}"
  grep -Fq "SETTINGS_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" "${capfile}"
  rm -f "${capfile}"
}

# ── run_silent masking (regression: the admin password was logged) ────────────
@test "run_silent masks registered secrets in the failure line" {
  # Regression: on failure run_silent printed the raw command, which carried
  # the generated super-admin password in plain text into the log.
  source "${LIB}/log.sh"
  source "${LIB}/run_silent.sh"
  INSTALL_LOG="$(mktemp)"
  mask_register "topsecret"
  run run_silent "leaky step" env NEW_SUPER_ADMIN_PASSWORD=topsecret false
  rm -f "${INSTALL_LOG}"
  [ "$status" -eq 1 ]
  [[ "${output}" == *"Command failed (leaky step)"* ]]
  [[ "${output}" != *"topsecret"* ]]
  [[ "${output}" == *"NEW_SUPER_ADMIN_PASSWORD=****"* ]]
}
