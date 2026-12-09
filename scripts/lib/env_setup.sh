# env_setup.sh — orchestrates .env: creation from the template, secret
# generation with the precedence rules, DATABASE_URL, service settings.
# Depends on: log, prompts, validation, env, secrets, db.
# shellcheck shell=bash

env_ensure_file() {
  # env_ensure_file — create .env (0600) from the repo template when absent;
  # an existing non-empty file is NEVER overwritten.
  mkdir -p "$(dirname "${ENV_FILE}")"
  if [ -s "${ENV_FILE}" ]; then
    info "${ENV_FILE} already exists — existing values are kept."
    chmod 600 "${ENV_FILE}"
    return 1   # signals "existing"
  fi
  if [ -f "${SOURCE_DIR}/${ENV_TEMPLATE}" ] && [ "${DRY_RUN:-0}" != "1" ]; then
    cp "${SOURCE_DIR}/${ENV_TEMPLATE}" "${ENV_FILE}"
    # The template ships example values; a real install writes real ones.
    sed -i '/^#/d; /^$/d' "${ENV_FILE}" 2>/dev/null || : > "${ENV_FILE}"
  else
    : > "${ENV_FILE}"
  fi
  chmod 600 "${ENV_FILE}"
  info "${ENV_FILE} created (mode 0600)."
  return 0
}

env_load_answer() {
  # env_load_answer <NAME> <default> — pull a value from .env if present.
  # Used so updates re-use previous answers instead of asking again.
  local name="$1" def="${2:-}"
  local v
  v="$(env_get "${name}")"
  printf '%s' "${v:-${def}}"
}

env_write_core() {
  # env_write_core — values that are install answers, not secrets.
  # $@: PORT DB_HOST DB_PORT DB_NAME DB_USER NODE_ENV
  # shellcheck disable=SC2034
  local port="$1" db_host="$2" db_port="$3" db_name="$4" db_user="$5" node_env="$6"
  env_set "NODE_ENV" "${node_env}"
  env_set "PORT" "${port}"
  env_set "APP_PORT" "${port}"
  env_set "DATABASE_URL" "${DATABASE_URL}"
}

env_write_optional() {
  # env_write_optional — commented-out optional integrations stay documented.
  for kv in \
    "PLUGNMEET_SERVER_URL=" \
    "PLUGNMEET_API_KEY=" \
    "PLUGNMEET_API_SECRET=" \
    "SMS_PROVIDER=" \
    "KAVENEGAR_API_KEY=" \
    "KAVENEGAR_SENDER="; do
    local key="${kv%%=*}"
    if ! env_has "${key}"; then
      printf '# %s=\n' "${key}" >> "${ENV_FILE}"
    fi
  done
}

env_write_secrets() {
  # env_write_secrets — generate only what has no source; enforce §5 rules.
  # The caller has already ensured DATABASE_URL/POSTGRES_PASSWORD consistency.
  local spec name source
  # Secrets that only exist to be random: generate when missing.
  # shellcheck disable=SC2086
  # shellcheck disable=SC2086
  for spec in ${SECRETS//|/ }; do
    name="${spec%%:*}"
    case "${name}" in
      POSTGRES_PASSWORD)
        # Handled together with db_provision (the DB stores its hash).
        continue ;;
    esac
    source="$(secret_source_of "${name}")"
    if [ "${source}" = "env" ]; then
      debug "${name}: value present — kept."
      continue
    fi
    if [ "${name}" = "SETTINGS_ENCRYPTION_KEY" ] && ! db_fresh; then
      # §5: a data-encrypting key must never be silently regenerated. Without
      # it, existing encrypted settings/admin credential become unreadable.
      die "SETTINGS_ENCRYPTION_KEY is missing but the database already contains data. Restore the original .env (or its backup) instead of regenerating this key; without it the encrypted data is unreadable."
    fi
    ensure_secret "${spec}"
  done
}
