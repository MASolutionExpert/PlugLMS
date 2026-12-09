# db.sh — PostgreSQL provisioning, DATABASE_URL building, migrate/seed/backup.
# PostgreSQL only (charter 2.4); pg_dump/psql are invoked with the URL or via
# the postgres admin user; identifiers and passwords are escaped properly.
# shellcheck shell=bash

sql_quote_lit() {
  # sql_quote_lit <value> — pure: single-quote literal for SQL (doubles ').
  local v="${1//\'/\'\'}"
  printf "'%s'" "${v}"
}

sql_quote_ident() {
  # sql_quote_ident <name> — pure: double-quoted identifier (doubles ").
  local v="${1//\"/\"\"}"
  printf '"%s"' "${v}"
}

psql_admin() {
  # psql_admin <sql> — run SQL as the local postgres admin user.
  # The installer only runs as root (require_root), so sudo is called
  # directly here; there is no run_as_root helper (regression: db.sh once
  # called a non-existent "run_as_root" and every psql_admin call died
  # with "run_as_root: command not found").
  sudo -u postgres psql -v ON_ERROR_STOP=1 -qAtX -c "${1}"
}

psql_url() {
  # psql_url <sql> — run SQL against DATABASE_URL.
  psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -qAtX -c "${1}"
}

role_exists() {
  # role_exists <name> — 0 when the role already exists.
  local name="$1"
  [ "$(sudo -u postgres psql -v ON_ERROR_STOP=1 -qAtX -d postgres \
    -c "SELECT 1 FROM pg_roles WHERE rolname=$(sql_quote_lit "${name}");" 2>/dev/null || true)" = "1" ]
}

db_exists() {
  # db_exists <name> — 0 when the database already exists.
  [ "$(sudo -u postgres psql -v ON_ERROR_STOP=1 -qAtX -d postgres \
    -c "SELECT 1 FROM pg_database WHERE datname=$(sql_quote_lit "${1}");" 2>/dev/null || true)" = "1" ]
}

db_provision() {
  # db_provision <db> <user> <password> — idempotent create + password reset.
  local db="$1" user="$2" password="$3"
  if ! role_exists "${user}"; then
    info "Creating PostgreSQL role ${user}…"
    psql_admin "CREATE ROLE $(sql_quote_ident "${user}") LOGIN PASSWORD $(sql_quote_lit "${password}");" \
      || die "Creating the role failed."
  else
    info "Role ${user} already exists — resetting its password to the configured value…"
    psql_admin "ALTER ROLE $(sql_quote_ident "${user}") WITH LOGIN PASSWORD $(sql_quote_lit "${password}");" \
      || die "Updating the role password failed."
  fi
  if ! db_exists "${db}"; then
    info "Creating database ${db} owned by ${user}…"
    psql_admin "CREATE DATABASE $(sql_quote_ident "${db}") OWNER $(sql_quote_ident "${user}");" \
      || die "Creating the database failed."
  else
    info "Database ${db} already exists."
    psql_admin "ALTER DATABASE $(sql_quote_ident "${db}") OWNER TO $(sql_quote_ident "${user}");" || true
  fi
  # Local trust rules: peer for the admin, scram for TCP.
  info "Granting the app role all privileges on its database…"
  psql_admin "GRANT ALL PRIVILEGES ON DATABASE $(sql_quote_ident "${db}") TO $(sql_quote_ident "${user}");" || true
}

build_database_url() {
  # build_database_url <host> <port> <db> <user> <password> — pure.
  # Percent-encodes the password so any allowed character stays valid.
  printf 'postgresql://%s:%s@%s:%s/%s?schema=public' \
    "$(urlencode "$4")" "$(urlencode "$5")" "$1" "$2" "$3"
}

db_test_connection() {
  # db_test_connection [url] — 0 when SELECT 1 succeeds.
  local url="${1:-${DATABASE_URL}}"
  psql "${url}" -qAtX -c 'SELECT 1;' >/dev/null 2>&1
}

db_migrate() {
  # db_migrate — applies pending migrations from INSTALL_DIR.
  # Intentional word splitting: MIGRATE_COMMAND holds several words.
  # shellcheck disable=SC2086
  ( cd "${INSTALL_DIR}" && run_silent "prisma migrate deploy" ${MIGRATE_COMMAND} ) \
    || die "Migration failed — the database was left unchanged for pending migrations; check the log."
}

db_seed() {
  # db_seed — idempotent seed (roles + super admin).
  # The seed is a plain node process: it reads the database URL, the admin
  # username and the encrypted password from the environment and never loads
  # .env itself (regression: the seed failed with "DATABASE_URL is not set").
  # The values are exported for this subshell only and stay masked in logs.
  local db_url admin_user admin_phone admin_pass enc_key
  db_url="${DATABASE_URL:-$(env_get DATABASE_URL)}"
  admin_user="$(env_get SUPER_ADMIN_USERNAME)"
  admin_phone="$(env_get SUPER_ADMIN_PHONE)"
  admin_pass="$(env_get SUPER_ADMIN_PASSWORD_ENCRYPTED)"
  enc_key="$(env_get SETTINGS_ENCRYPTION_KEY)"
  mask_register "${admin_pass}"
  mask_register "${enc_key}"
  # Intentional word splitting: SEED_COMMAND holds several words.
  # shellcheck disable=SC2086
  ( cd "${INSTALL_DIR}" \
      && DATABASE_URL="${db_url}" \
         SUPER_ADMIN_USERNAME="${admin_user}" \
         SUPER_ADMIN_PHONE="${admin_phone}" \
         SUPER_ADMIN_PASSWORD_ENCRYPTED="${admin_pass}" \
         SETTINGS_ENCRYPTION_KEY="${enc_key}" \
         run_silent "seed" ${SEED_COMMAND} ) || die "Seeding failed."
}

db_backup() {
  # db_backup <target-file> — plain pg_dump via DATABASE_URL.
  local target="$1"
  [ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is not loaded."
  mkdir -p "$(dirname "${target}")"
  info "Backing up the database to ${target}…"
  pg_dump "${DATABASE_URL}" -f "${target}" || die "pg_dump failed — update aborted, nothing was changed."
  log_file "Backup written: ${target}"
}

db_restore() {
  # db_restore <source-file> [url] — psql restore into the (existing) database.
  local source="$1" url="${2:-${DATABASE_URL}}"
  [ -f "${source}" ] || die "Backup file not found: ${source}"
  psql "${url}" -v ON_ERROR_STOP=1 -f "${source}" || die "Restore failed."
  info "Restore finished."
}

db_list_backups() {
  # db_list_backups — newest first.
  [ -d "${BACKUP_DIR}" ] || return 0
  ls -1t "${BACKUP_DIR}"/*.sql 2>/dev/null || true
}

latest_backup() {
  # latest_backup → path of the newest backup or nothing.
  db_list_backups | head -1
}
